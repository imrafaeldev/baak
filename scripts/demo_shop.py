#!/usr/bin/env python3
"""Open a sample shop in Baak: graph, Specs, Changes on a roadmap and a Canvas.

Needs only Python 3 and the installed `baak` command. Everything lives in a temporary folder with its own database and
settings, removed on exit. The shop is fictional and its dates are staged (BAAK_NOW), so the graph has a history to play;
the code, the tests and the evidence are real files and real runs.
"""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from urllib.error import URLError
from urllib.request import urlopen

PROJECT = "shop"
CANVAS = "retry-charges-once"
STALE_FILE = "services/payments/charge.py"

# ---------------------------------------------------------------------------------------------------- the shop's code

CHARGE = '''"""Charges an order once, however many times the request arrives."""

RETRY_WINDOW_HOURS = 24


def idempotency_key(order_id: str) -> str:
    """One key per order: a retry repeats it."""
    return f"order:{order_id}"


def charge(order_id: str, amount: int, gateway, ledger: dict) -> str:
    """Returns the charge id; a known key never reaches the gateway again."""
    key = idempotency_key(order_id)
    if key in ledger:
        return ledger[key]
    ledger[key] = gateway(amount)
    return ledger[key]
'''

RESERVE = '''"""Holds stock while the customer pays."""


def reserve(stock: dict, sku: str, quantity: int) -> bool:
    """Takes the units only when all of them are available."""
    if stock.get(sku, 0) < quantity:
        return False
    stock[sku] -= quantity
    return True
'''

TESTS = '''"""Checks used as evidence of the sample Changes: python3 tests/check.py <name>."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services.inventory.reserve import reserve
from services.payments.charge import charge


def retry_charges_once():
    calls = []
    gateway = lambda amount: calls.append(amount) or f"ch_{len(calls)}"
    ledger = {}
    assert charge("1001", 4200, gateway, ledger) == charge("1001", 4200, gateway, ledger)
    assert calls == [4200], calls


def new_order_is_charged():
    calls = []
    gateway = lambda amount: calls.append(amount) or f"ch_{len(calls)}"
    ledger = {}
    assert charge("1001", 4200, gateway, ledger) != charge("1002", 4200, gateway, ledger)
    assert len(calls) == 2


def reserve_when_available():
    stock = {"mug": 3}
    assert reserve(stock, "mug", 2) and stock == {"mug": 1}


def refuse_when_short():
    stock = {"mug": 1}
    assert not reserve(stock, "mug", 2) and stock == {"mug": 1}


if __name__ == "__main__":
    name = sys.argv[1].replace("-", "_")
    globals()[name]()
    print(f"PASS {sys.argv[1]}")
'''

# ---------------------------------------------------------------------------------------------------- what Baak knows
# service: (title, summary, {node type: [(title, summary)]}); the ids come from the titles

SERVICES = {
    "storefront": ("Storefront", "Web shop: browsing, cart and checkout pages.", {
        "module": [("Product page", "Shows price, stock and reviews of a product."), ("Checkout page", "Collects address and payment, then submits the order once.")],
        "decision": [("Render product pages on the server", "Search engines and slow phones get the content without waiting for scripts.")],
        "flow": [("Guest purchase", "Buying without an account, with only an email.")],
    }),
    "mobile-app": ("Mobile app", "Shop app for iOS and Android.", {
        "module": [("Offline cart", "Keeps the cart on the phone and merges it at sign-in."), ("Push permission", "Asks for notifications after the first order.")],
        "business-rule": [("Cart merge keeps the larger quantity", "When the phone and the account disagree, the larger quantity stays.")],
    }),
    "api-gateway": ("API gateway", "Single entry for web, app and partners.", {
        "module": [("Rate limiter", "Limits requests per customer and per partner."), ("Request tracing", "Gives every request an id that follows it across services.")],
        "decision": [("Partners use their own rate limit", "A partner integration cannot slow down shoppers.")],
        "runbook": [("Gateway answers 429 to everyone", "Check the shared limiter before raising the limits.")],
    }),
    "catalog": ("Catalog", "Products, categories and descriptions.", {
        "module": [("Product importer", "Loads supplier files and reports the rows it refused.")],
        "endpoint": [("GET /products", "Lists products by category, page by page."), ("GET /products/{sku}", "One product with its variants.")],
        "table": [("products", "One row per product variant."), ("categories", "Category tree.")],
        "event": [("product.updated", "A product changed its title, price or photos.")],
        "business-rule": [("A product without a photo stays hidden", "It appears in the back office only.")],
    }),
    "search": ("Search", "Finds products by text and filters.", {
        "module": [("Index builder", "Rebuilds the index from catalog events."), ("Synonyms", "Terms that mean the same product.")],
        "endpoint": [("GET /search", "Ranked products with their facets.")],
        "decision": [("Search reads only its own index", "A slow catalog never slows down search.")],
    }),
    "pricing": ("Pricing", "Final price with taxes and promotions.", {
        "module": [("Tax calculator", "Applies the tax of the delivery address."), ("Promotion engine", "Chooses the best promotion for the cart.")],
        "endpoint": [("POST /quotes", "Price of a cart, valid for fifteen minutes.")],
        "table": [("promotions", "Active and scheduled promotions.")],
        "business-rule": [("Only one promotion per order", "The customer gets the best one."), ("A quote is valid for fifteen minutes", "After that the cart is priced again.")],
    }),
    "cart": ("Cart", "What the customer intends to buy.", {
        "endpoint": [("PUT /cart/items", "Adds, changes or removes an item.")],
        "table": [("carts", "Open carts, removed after thirty days.")],
        "event": [("cart.abandoned", "Nothing changed for one day.")],
        "business-rule": [("A cart holds up to fifty items", "Larger orders go through sales.")],
    }),
    "checkout": ("Checkout", "Turns a cart into a paid order.", {
        "module": [("Order builder", "Freezes prices and address in the order."), ("Payment step", "Charges the order through Payments and handles the answer.")],
        "endpoint": [("POST /checkout", "Places the order.")],
        "flow": [("Place an order", "Quote, reserve stock, charge, confirm."), ("Payment declined", "Releases the stock and lets the customer try another card.")],
        "decision": [("Reserve stock before charging", "Nobody pays for something that is sold out.")],
    }),
    "orders": ("Orders", "Order history and status.", {
        "module": [("Status machine", "Allowed transitions between order states.")],
        "endpoint": [("GET /orders/{id}", "Order with items, payment and delivery.")],
        "table": [("orders", "One row per order."), ("order_items", "Items with the price that was charged.")],
        "event": [("order.placed", "The order was paid."), ("order.cancelled", "The order was cancelled before shipping.")],
        "business-rule": [("A shipped order cannot be cancelled", "The customer asks for a return instead.")],
    }),
    "payments": ("Payments", "Charges, retries and receipts.", {
        "module": [("Charge", "Charges an order once, however many times the request arrives."), ("Gateway adapter", "Talks to the card processor.")],
        "endpoint": [("POST /payments", "Charges an order.")],
        "table": [("payments", "Every attempt, approved or not.")],
        "event": [("payment.approved", "The charge went through."), ("payment.declined", "The processor refused the card.")],
        "business-rule": [("A retried payment charges once", "The idempotency key comes from the order. For 24 hours a repeated request returns the first charge.")],
        "decision": [("The idempotency key comes from the order", "The browser may lose its own key; the order id survives a page reload.")],
        "runbook": [("The card processor is down", "Queue the charges and tell the customer the order is pending.")],
    }),
    "refunds": ("Refunds", "Gives the money back, in full or in part.", {
        "module": [("Refund calculator", "How much can still be refunded.")],
        "endpoint": [("POST /refunds", "Refunds an order or some of its items.")],
        "table": [("refunds", "Refunds with their reason.")],
        "event": [("refund.completed", "The money is on its way back.")],
        "business-rule": [("Refunds never exceed the amount paid", "The sum of all refunds of an order is limited by its charge.")],
        "flow": [("Return a product", "Label, inspection, refund.")],
    }),
    "inventory": ("Inventory", "Stock per warehouse.", {
        "module": [("Stock reservation", "Holds stock while the customer pays."), ("Stock count", "Corrects the numbers after a physical count.")],
        "endpoint": [("POST /reservations", "Holds units for an order.")],
        "table": [("stock_levels", "Units per product and warehouse.")],
        "event": [("stock.low", "A product is below its minimum.")],
        "business-rule": [("A reservation expires in fifteen minutes", "The units go back to the shelf.")],
    }),
    "shipping": ("Shipping", "Carriers, labels and tracking.", {
        "module": [("Carrier selection", "Chooses price or speed for the address."), ("Label printer", "Prints the label in the format of the carrier.")],
        "endpoint": [("GET /shipments/{id}", "Where the parcel is.")],
        "table": [("shipments", "One row per parcel.")],
        "event": [("shipment.delivered", "The carrier confirmed the delivery.")],
        "decision": [("Split shipments by warehouse", "Items that are ready do not wait for the others.")],
    }),
    "customers": ("Customers", "Accounts, addresses and consent.", {
        "module": [("Address book", "Checks and stores addresses."), ("Consent record", "What the customer agreed to receive.")],
        "endpoint": [("GET /customers/me", "The signed-in customer.")],
        "table": [("customers", "One row per account.")],
        "business-rule": [("Marketing needs explicit consent", "Order messages do not.")],
        "flow": [("Delete an account", "Erases personal data and keeps the invoices.")],
    }),
    "auth": ("Auth", "Sign-in and sessions.", {
        "module": [("Session store", "Active sessions and their devices."), ("Passkeys", "Sign-in without a password.")],
        "endpoint": [("POST /sessions", "Signs in.")],
        "decision": [("Sessions live on the server", "Signing out works at once on every device.")],
        "runbook": [("Many failed sign-ins", "Raise the challenge level before blocking addresses.")],
    }),
    "notifications": ("Notifications", "Email, push and text messages.", {
        "module": [("Template renderer", "Fills the message in the customer's language."), ("Delivery queue", "Sends and retries with a limit.")],
        "table": [("messages", "What was sent, to whom and when.")],
        "business-rule": [("No message at night", "Marketing waits until eight in the morning.")],
    }),
    "invoicing": ("Invoicing", "Invoices and accounting export.", {
        "module": [("Invoice numbering", "Sequential numbers without gaps.")],
        "table": [("invoices", "Issued invoices.")],
        "event": [("invoice.issued", "The invoice is available.")],
        "business-rule": [("An issued invoice never changes", "A correction issues a credit note.")],
    }),
    "reviews": ("Reviews", "Ratings and comments.", {
        "module": [("Moderation", "Holds suspicious comments for a person to read.")],
        "endpoint": [("POST /reviews", "Rates a product.")],
        "table": [("reviews", "Ratings with their moderation state.")],
        "business-rule": [("Only buyers can review", "The order must have been delivered.")],
    }),
}

# (from, relation, to, why); a name is "service" or "service/Title"
LINKS = [
    ("storefront", "calls", "api-gateway", "Every request of the site goes through the gateway."),
    ("mobile-app", "calls", "api-gateway", "The app uses the same entry as the site."),
    ("api-gateway", "calls", "catalog", "Product pages."),
    ("api-gateway", "calls", "search", "Product search."),
    ("api-gateway", "calls", "cart", "Cart operations."),
    ("api-gateway", "calls", "checkout", "Placing orders."),
    ("api-gateway", "calls", "orders", "Order history."),
    ("api-gateway", "depends-on", "auth", "Checks the session of each request."),
    ("api-gateway", "calls", "customers", "Account pages."),
    ("storefront/Product page", "calls", "catalog/GET /products/{sku}", "Loads the product."),
    ("storefront/Product page", "calls", "reviews", "Shows the ratings."),
    ("storefront/Checkout page", "calls", "checkout/POST /checkout", "Submits the order once."),
    ("storefront/Guest purchase", "depends-on", "checkout/Place an order", "Same steps, without an account."),
    ("mobile-app/Offline cart", "calls", "cart/PUT /cart/items", "Merges at sign-in."),
    ("search", "consumes", "catalog/product.updated", "Keeps the index current."),
    ("search/Index builder", "depends-on", "catalog", "Reads the products to index."),
    ("cart", "calls", "pricing/POST /quotes", "Shows the total."),
    ("cart", "depends-on", "catalog", "Checks that the product exists."),
    ("checkout", "depends-on", "cart", "Starts from the cart."),
    ("checkout", "calls", "pricing", "Freezes the price."),
    ("checkout", "calls", "inventory/POST /reservations", "Holds the stock first."),
    ("checkout/Payment step", "calls", "payments/POST /payments", "Charges after the reservation."),
    ("checkout/Order builder", "calls", "orders", "Creates the order."),
    ("checkout/Place an order", "applies-rule", "payments/A retried payment charges once", "The customer may click twice."),
    ("checkout/Reserve stock before charging", "related-to", "inventory/Stock reservation", "The reservation makes the order possible."),
    ("checkout/Payment declined", "consumes", "payments/payment.declined", "Releases the stock."),
    ("payments/Charge", "applies-rule", "payments/A retried payment charges once", "Looks up the key before calling the processor."),
    ("payments/A retried payment charges once", "decided-by", "payments/The idempotency key comes from the order", "Why the order id is the key."),
    ("payments/POST /payments", "depends-on", "payments/Charge", "The endpoint runs the charge."),
    ("payments/Charge", "depends-on", "payments/Gateway adapter", "Calls the processor."),
    ("payments/The card processor is down", "related-to", "payments/Gateway adapter", "Where the failure shows up."),
    ("orders", "consumes", "payments/payment.approved", "Marks the order as paid."),
    ("refunds", "calls", "payments", "Returns the money through the original charge."),
    ("refunds/Refund calculator", "depends-on", "payments/payments", "Reads how much was charged."),
    ("refunds/Return a product", "depends-on", "shipping", "Issues the return label."),
    ("refunds", "depends-on", "orders", "Reads the items of the order."),
    ("inventory", "consumes", "orders/order.cancelled", "Returns the units."),
    ("inventory/Stock reservation", "applies-rule", "inventory/A reservation expires in fifteen minutes", "Frees abandoned units."),
    ("shipping", "consumes", "orders/order.placed", "Prepares the parcel."),
    ("shipping", "depends-on", "inventory", "Knows the warehouse of each item."),
    ("notifications", "consumes", "orders/order.placed", "Order confirmation."),
    ("notifications", "consumes", "shipping/shipment.delivered", "Delivery notice."),
    ("notifications", "consumes", "refunds/refund.completed", "Refund notice."),
    ("notifications", "consumes", "cart/cart.abandoned", "Reminder."),
    ("notifications/Template renderer", "depends-on", "customers", "Language of the customer."),
    ("notifications", "applies-rule", "customers/Marketing needs explicit consent", "Checks the consent before sending."),
    ("invoicing", "consumes", "payments/payment.approved", "Issues the invoice."),
    ("invoicing", "consumes", "refunds/refund.completed", "Issues the credit note."),
    ("reviews", "depends-on", "orders", "Checks the purchase."),
    ("reviews/Only buyers can review", "related-to", "shipping/shipment.delivered", "Reviews open after the delivery."),
    ("customers", "depends-on", "auth", "Signed-in customer."),
    ("customers/Delete an account", "applies-rule", "invoicing/An issued invoice never changes", "Invoices survive the account."),
    ("pricing", "consumes", "catalog/product.updated", "Refreshes the base price."),
    ("pricing/Promotion engine", "applies-rule", "pricing/Only one promotion per order", "Picks the best one."),
]

# id, title, phase, dependencies, capability, requirement, statement, scenarios (id, name, when, then), how far it goes
CHANGES = [
    ("reserve-stock-at-checkout", "Reserve stock before charging", ("F1", "Reliable checkout"), [], "checkout/stock", "reserve-before-charge",
     "The checkout MUST hold every item before it charges the order.",
     [("reserve-when-available", "Units are available", "WHEN the stock covers the order", "THEN the units are held"),
      ("refuse-when-short", "Not enough units", "WHEN one item is short", "THEN nothing is held and the order is refused")], "done"),
    ("retry-payment-once", "Retry a payment without charging twice", ("F1", "Reliable checkout"), ["reserve-stock-at-checkout"], "payments/charge", "single-charge",
     "A repeated payment request MUST return the first charge of the order.",
     [("retry-charges-once", "The same order is sent twice", "WHEN the request of an order repeats", "THEN the card is charged once"),
      ("new-order-is-charged", "Another order", "WHEN a different order is paid", "THEN it gets its own charge")], "done"),
    ("partial-refunds", "Refund some items of an order", ("F2", "Better returns"), ["retry-payment-once"], "refunds/amount", "partial-amount",
     "A refund MUST be limited to the amount still not refunded.",
     [("some-items", "Two of three items", "WHEN two items are returned", "THEN only their price is refunded"),
      ("over-the-limit", "More than what was paid", "WHEN the refund exceeds the remaining amount", "THEN it is refused")], "started"),
    ("return-label-in-app", "Return label in the app", ("F2", "Better returns"), ["partial-refunds"], "refunds/label", "label-in-app",
     "The app MUST show the return label right after the request.",
     [("label-ready", "Label at once", "WHEN the customer asks for a return", "THEN the label appears in the app")], "proposed"),
    ("refund-status-messages", "Tell the customer where the refund is", ("F2", "Better returns"), ["partial-refunds"], "notifications/refund", "refund-status",
     "The customer MUST receive a message at each step of the refund.",
     [("each-step", "Every step", "WHEN the refund changes state", "THEN one message is sent")], "proposed"),
    ("passkey-sign-in", "Sign in with a passkey", ("F3", "Returning customers"), [], "auth/passkeys", "passkey",
     "A customer MUST be able to sign in without a password.",
     [("known-device", "Known device", "WHEN the device has a passkey", "THEN the customer signs in with it")], "started"),
    ("saved-cards", "Pay with a saved card", ("F3", "Returning customers"), ["retry-payment-once", "passkey-sign-in"], "payments/saved-cards", "saved-card",
     "The checkout MUST offer the cards the customer chose to keep.",
     [("one-saved-card", "One saved card", "WHEN the customer has a saved card", "THEN the checkout offers it first")], "proposed"),
    ("buy-again", "Buy a past order again", ("F3", "Returning customers"), ["saved-cards"], "orders/buy-again", "buy-again",
     "A past order MUST fill the cart with the items still on sale.",
     [("item-gone", "An item is gone", "WHEN one item is no longer sold", "THEN the others go to the cart")], "proposed"),
]


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


class Shop:
    """The workspace on disk and the ids of what is recorded about it."""

    def __init__(self, root):
        self.root = root
        self.ids = {}
        self.sources = {}

    def write(self, path, text):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")

    def append(self, path, text):
        """Adds a piece to a file and says in which lines it is."""
        file = self.root / path
        before = file.read_text(encoding="utf-8") if file.exists() else ""
        self.write(path, before + text + "\n")
        start = before.count("\n") + 1
        kind = {"kind": "doc"} if path.endswith(".md") else {"kind": "code", "repo": "workspace"}
        return {**kind, "path": path, "lines": [start, start + text.rstrip("\n").count("\n")]}

    def build(self):
        self.write(STALE_FILE, CHARGE)
        self.write("services/inventory/reserve.py", RESERVE)
        self.write("tests/check.py", TESTS)
        for service, (title, summary, groups) in SERVICES.items():
            self.ids[service] = f"service:{service}"
            self.sources[service] = self.append(f"services/{service}/README.md", f"# {title}\n\n{summary}\n")
            for kind, items in groups.items():
                for name, text in items:
                    key = f"{service}/{name}"
                    self.ids[key] = f"{kind}:{service}-{slug(name)}"
                    self.sources[key] = self.piece(service, kind, name, text)
        charge = {"kind": "code", "repo": "workspace", "path": STALE_FILE}
        self.sources["payments/Charge"] = {**charge, "lines": [11, 17]}
        self.sources["payments/A retried payment charges once"] = {**charge, "lines": [3, 8]}
        self.sources["inventory/Stock reservation"] = {"kind": "code", "repo": "workspace", "path": "services/inventory/reserve.py", "lines": [4, 9]}

    def piece(self, service, kind, name, text):
        base = f"services/{service}"
        if kind == "endpoint":
            return self.append(f"{base}/routes.py", f'# {text}\nroute("{name}", handler="{slug(name)}")\n')
        if kind == "table":
            return self.append(f"{base}/schema.sql", f"-- {text}\ncreate table {name} (id text primary key);\n")
        if kind == "event":
            return self.append(f"{base}/events.py", f'# {text}\nevent("{name}")\n')
        if kind == "module":
            return self.append(f"{base}/{slug(name).replace('-', '_')}.py", f'"""{text}"""\n')
        folder = {"decision": "decisions", "runbook": "runbooks"}.get(kind, "product")
        return self.append(f"docs/{folder}/{service}.md", f"## {name}\n\n{text}\n")

    def batches(self):
        """The record of each service, in the order the team wrote it down, then the links between services."""
        for service, (title, summary, groups) in SERVICES.items():
            ops = [self.node(service, "service", title, summary)]
            for kind, items in groups.items():
                relation = {"endpoint": "exposes", "table": "persists-to", "event": "publishes", "business-rule": "applies-rule", "decision": "decided-by"}.get(kind)
                for name, text in items:
                    key = f"{service}/{name}"
                    ops.append(self.node(key, kind, name, text))
                    ends = (self.ids[service], relation, self.ids[key]) if relation else (self.ids[key], "part-of", self.ids[service])
                    ops.append(self.link(*ends, f"{name}: {title}.", self.sources[key]))
            yield ops
        for start in range(0, len(LINKS), 9):
            yield [self.link(self.ids[a], kind, self.ids[b], why, self.sources[a]) for a, kind, b, why in LINKS[start:start + 9]]

    def node(self, key, kind, title, summary):
        return {"op": "create_node", "type": kind, "id": self.ids[key], "title": title, "summary": summary, "sources": [self.sources[key]], "noDomain": True}

    @staticmethod
    def link(origin, kind, target, why, source):
        return {"op": "link", "from": origin, "type": kind, "to": target, "description": why, "sources": [source]}


def contract(item):
    cid, title, _, needs, capability, requirement, statement, scenarios, _ = item
    ref = f"{capability}#{requirement}"
    return {
        "esquema": 1, "id": cid, "titulo": title, "motivacao": statement, "objetivo": title + ".",
        "escopo": [capability], "naoObjetivos": [], "design": statement, "decisoes": [], "dependencias": needs,
        "deltas": [{"id": requirement, "capacidade": capability, "operacao": "adicionar", "requisito": requirement, "nome": title,
                    "conteudo": {"enunciado": statement, "cenarios": [{"id": s, "nome": n, "passos": [when, then]} for s, n, when, then in scenarios],
                                 "nos": [f"service:{'payments' if cid == 'saved-cards' else capability.split('/')[0]}"], "fontes": []}}],
        "tarefas": [
            {"id": "build", "titulo": "Write the code and its check", "escopo": [f"services/{capability.split('/')[0]}"], "cenarios": [f"{ref}#{s[0]}" for s in scenarios], "criterios": ["Every scenario has a check that runs."]},
            {"id": "tell-support", "titulo": "Update the page support reads", "depende": ["build"], "escopo": ["docs"], "cenarios": [], "criterios": ["The page explains the new behavior."]},
        ],
    }


def canvas(shop):
    rule, charge, decision = (shop.ids[f"payments/{n}"] for n in ("A retried payment charges once", "Charge", "The idempotency key comes from the order"))
    source = f"code:workspace:{STALE_FILE}"
    show = lambda node: {"op": "revelar", "alvo": {"bloco": "path", "no": node}}
    send = lambda a, b, text: {"op": "transferir", "de": {"bloco": "path", "no": a}, "para": {"bloco": "path", "no": b}, "rotulo": text}
    state = lambda node, value: {"op": "transformar", "alvo": {"bloco": "path", "no": node}, "estado": value}
    return {
        "versao": 1, "titulo": "A customer clicks Pay twice", "descricao": "Why the card is charged once, step by step.",
        "nos": [rule, charge, decision], "fontes": [source],
        "secoes": [
            {"id": "path", "titulo": "The two clicks", "pergunta": "What happens to the second request?", "blocos": [
                {"id": "path", "tipo": "diagrama", "direcao": "LR", "titulo": "Same order, same key", "nos": [
                    {"id": "customer", "rotulo": "Customer"}, {"id": "checkout", "rotulo": "Checkout", "no": "service:checkout"},
                    {"id": "charge", "rotulo": "Charge", "no": charge, "importancia": "primaria"}, {"id": "ledger", "rotulo": "Known keys", "detalhes": "One key per order."},
                    {"id": "processor", "rotulo": "Card processor", "detalhes": "Called once."}],
                 "arestas": [{"de": "customer", "para": "checkout", "rotulo": "Pay"}, {"de": "checkout", "para": "charge", "rotulo": "order id"},
                             {"de": "charge", "para": "ledger", "rotulo": "look up"}, {"de": "charge", "para": "processor", "rotulo": "first time only"}]},
                {"id": "talk", "tipo": "visual", "padrao": "sequencia", "titulo": "In order", "dados": {
                    "participantes": [{"id": "checkout", "rotulo": "Checkout"}, {"id": "payments", "rotulo": "Payments"}, {"id": "processor", "rotulo": "Card processor"}],
                    "mensagens": [{"id": "m1", "de": "checkout", "para": "payments", "rotulo": "Charge order 1001", "natureza": "pedido"},
                                  {"id": "m2", "de": "payments", "para": "processor", "rotulo": "Charge the card", "natureza": "pedido"},
                                  {"id": "m3", "de": "processor", "para": "payments", "rotulo": "ch_1", "natureza": "resposta"},
                                  {"id": "m4", "de": "checkout", "para": "payments", "rotulo": "Charge order 1001 again", "natureza": "pedido"},
                                  {"id": "m5", "de": "payments", "para": "checkout", "rotulo": "ch_1, no new charge", "natureza": "resposta"}]}}]},
            {"id": "code", "titulo": "Where it is in the code", "pergunta": "Which lines guarantee it?", "blocos": [
                {"id": "excerpt", "tipo": "visual", "padrao": "codigo-anotado", "titulo": "The key is looked up first", "dados": {
                    "linguagem": "python", "arquivo": STALE_FILE, "codigo": "\n".join(CHARGE.splitlines()[10:17]),
                    "anotacoes": [{"id": "key", "inicio": 3, "fim": 3, "texto": "The key comes from the order."}, {"id": "known", "inicio": 4, "fim": 5, "texto": "A known key returns the first charge."}]}},
                {"id": "around", "tipo": "grafo", "titulo": "What depends on it", "nos": [rule, charge], "profundidade": 1}]},
        ],
        "roteiro": {"cenas": [{"id": "twice", "titulo": "Two clicks, one charge", "passos": [
            {"id": "s1", "explicacao": "The customer pays for order 1001.", "operacoes": [show("customer"), show("checkout"), send("customer", "checkout", "Pay")]},
            {"id": "s2", "explicacao": "Checkout asks Payments to charge it.", "operacoes": [show("charge"), send("checkout", "charge", "order 1001")]},
            {"id": "s3", "explicacao": "The key is new, so the processor charges the card.", "operacoes": [show("ledger"), show("processor"), send("charge", "processor", "first time"), state("processor", "sucesso")]},
            {"id": "s4", "explicacao": "The customer clicks again. The key is known and the first charge is returned.", "operacoes": [send("customer", "checkout", "Pay again"), send("charge", "ledger", "known key"), state("ledger", "sucesso")]},
        ]}]},
    }


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run_demo(binary, port, check, lang):
    with tempfile.TemporaryDirectory(prefix="baak-shop-") as temp:
        temp = Path(temp)
        root = temp / PROJECT
        env = {key: value for key, value in os.environ.items() if not key.startswith("BAAK_")}
        env.update(BAAK_CONFIG_DIR=str(temp / "config"), BAAK_LANG=lang, BAAK_AGENT="demo", BAAK_AUTH_MODE="off", PYTHONDONTWRITEBYTECODE="1",
                   RUST_LOG="error", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        database = [binary, "--database-url", f"sqlite:{temp / 'shop.db'}"]
        today = datetime.now(timezone.utc).replace(microsecond=0)
        # the screens read the language from the settings of the installation, not from BAAK_LANG
        (temp / "config").mkdir(mode=0o700)
        settings = temp / "config" / "setup.json"
        settings.write_text(json.dumps({"revision": 1, "complete": True, "database_url": f"sqlite:{temp / 'shop.db'}", "language": lang}), encoding="utf-8")
        settings.chmod(0o600)

        def baak(*args, payload=None, ago=0.0, ok=(0,)):
            staged = {"BAAK_NOW": (today - timedelta(days=ago)).isoformat()} if ago else {}
            result = subprocess.run([*database, "--project", PROJECT, *args], cwd=root, env={**env, **staged}, text=True, capture_output=True,
                                    input=json.dumps(payload) if payload is not None else None)
            if result.returncode not in ok:
                raise SystemExit(f"baak {' '.join(args[:3])} failed:\n{result.stdout}{result.stderr}")
            return result.stdout

        shop = Shop(root)
        root.mkdir()
        shop.build()
        git = ["git", "-c", "user.name=Shop team", "-c", "user.email=team@shop.example", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"]
        for command in (["init", "-q"], ["add", "."], ["commit", "-qm", "Sample shop"]):
            subprocess.run([*git, *command], cwd=root, env=env, check=True)

        baak("project", "create", PROJECT, "--root", str(root))
        batches = list(shop.batches())
        for i, operations in enumerate(batches):
            baak("record", "--from-json", "-", payload={"operations": operations}, ago=6 - 5.5 * i / len(batches))
        document = canvas(shop)
        baak("canvas", "validate", "--from-json", "-", payload=document)
        baak("canvas", "create", "--id", CANVAS, "--from-json", "-", payload=document)

        for item in CHANGES:
            cid, _, (phase, name), _, capability, requirement, _, scenarios, reach = item
            revision = ("--revision", "1")
            baak("change", "create", "--from", "-", payload=contract(item))
            baak("change", "phase", cid, phase, "--name", name)
            if reach == "proposed":
                continue
            for task in ("build", "tell-support"):
                baak("change", "classify", cid, task, "--level", "simples", "--reason", "Local and easy to undo.", *revision)
            baak("change", "start", cid, *revision)
            if reach == "started":
                continue
            source = "services/payments/charge.py" if cid == "retry-payment-once" else "services/inventory/reserve.py"
            for scenario, *_ in scenarios:
                baak("change", "evidence", cid, *revision, "--scenario", f"{capability}#{requirement}#{scenario}", "--task", "build", "--environment", "sample shop",
                     "--source", f"code:workspace:{source}", "--run", "--", sys.executable, "tests/check.py", scenario)
            for task in ("build", "tell-support"):
                baak("change", "task", cid, task, "concluida", *revision)
            report = json.loads(baak("change", "verify", cid, *revision))["verification"]
            if report["resultado"] != "aprovado":
                raise SystemExit(json.dumps(report, indent=2))
            baak("change", "archive", cid, *revision)

        # someone edits the code a rule points to: the rule now asks for a review
        file = root / STALE_FILE
        file.write_text(file.read_text(encoding="utf-8").replace("RETRY_WINDOW_HOURS = 24", "RETRY_WINDOW_HOURS = 72"), encoding="utf-8")
        baak("verify-sources", ok=(0, 1))
        print(f"{len(shop.ids)} facts, {len(CHANGES)} Changes and 1 Canvas in a temporary project", flush=True)

        origin = f"http://127.0.0.1:{port or free_port()}"
        with (temp / "server.log").open("w+") as log, subprocess.Popen([*database, "serve", "--addr", origin.removeprefix("http://")], cwd=root, env=env, stdout=log, stderr=log) as server:
            try:
                for _ in range(100):
                    try:
                        with urlopen(f"{origin}/api/projects?light=true", timeout=1):
                            break
                    except (URLError, OSError):
                        if server.poll() is not None:
                            break
                        time.sleep(0.1)
                if server.poll() is not None:
                    log.seek(0)
                    raise SystemExit(log.read())
                page = f"{origin}/#/p/{PROJECT}"
                for label, path in (("Graph", "graph"), ("Canvas", f"canvas/{CANVAS}"), ("Roadmap", "roadmap?vista=raias"), ("Change", "changes/retry-payment-once"), ("Review", "pending")):
                    print(f"{label + ':':9}{page}/{path}", flush=True)
                if check:
                    context = json.loads(baak("context", "retry a payment"))
                    if not any(item["id"].endswith("a-retried-payment-charges-once") for item in context["attention"]):
                        raise SystemExit("The edited rule is not waiting for a review.")
                    with urlopen(f"{origin}/api/locale", timeout=5) as reply:
                        if json.load(reply)["language"] != lang:
                            raise SystemExit("The screens would open in another language.")
                    return
                print(f"Files:   {root}\nTry:     baak --database-url sqlite:{temp / 'shop.db'} --project {PROJECT} context \"retry a payment\"\nPress Ctrl+C to stop and remove it.", flush=True)
                server.wait()
            finally:
                if server.poll() is None:
                    server.terminate()
                    server.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--baak", default=shutil.which("baak"), help="the baak command (default: the installed one)")
    parser.add_argument("--port", type=int, default=0, help="loopback port, chosen automatically by default")
    parser.add_argument("--lang", choices=("en-US", "pt-BR"), default="en-US", help="language of the interface; the sample is in English")
    parser.add_argument("--check", action="store_true", help="build the sample, check it and exit")
    options = parser.parse_args()
    if not options.baak:
        parser.error("Install Baak first: https://github.com/imrafaeldev/baak/releases/latest")
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # closed by another program: clean up too
    try:
        run_demo(str(Path(options.baak).resolve()), options.port, options.check, options.lang)
    except KeyboardInterrupt:
        pass
