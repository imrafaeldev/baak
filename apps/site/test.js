import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync("dist/" + path, "utf8");
const urls = [...read("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map(
  (m) => m[1],
);
test("discovery", () => {
  assert.equal(new Set(urls).size, 8);
  assert.ok(read("robots.txt").includes(new URL("/sitemap.xml", urls[0]).href));
  for (const url of urls)
    if (!url.endsWith("/blog/"))
      assert.ok(read("llms.txt").includes("(" + url + ")"));
});
for (const url of urls)
  test(url, () => {
    const path = new URL(url).pathname;
    const html = read(path + "index.html");
    assert.ok(html.includes('rel="canonical" href="' + url + '"'));
    assert.equal(html.match(/<h1>/g)?.length, 1);
    assert.ok(html.includes('name="description"'));
    for (const lang of ["en", "pt-BR", "x-default"])
      assert.ok(html.includes('hreflang="' + lang + '"'));
    const schema = JSON.parse(
      html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1],
    )["@graph"];
    assert.ok(schema.some((s) => s.url === url));
    if (!path.includes("blog")) {
      const faq = schema.find((s) => s["@type"] === "FAQPage");
      for (const q of faq.mainEntity)
        assert.ok(html.includes("<p>" + q.acceptedAnswer.text + "</p>"));
    }
    for (const [, link] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const u = new URL(link, url);
      if (u.origin !== new URL(url).origin || !u.pathname.endsWith("/"))
        continue;
      assert.ok(urls.includes(u.origin + u.pathname), link);
      if (u.hash)
        assert.ok(
          read(u.pathname + "index.html").includes(
            'id="' + u.hash.slice(1) + '"',
          ),
          link,
        );
    }
  });
for (const root of ["/", "/pt-br/"])
  test("Scroll story " + root, () => {
    const html = read(root + "index.html");
    assert.equal(html.match(/id="chapter-/g).length, 5);
    assert.equal(html.match(/data-node=/g).length, 4);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g))
      assert.ok(html.includes('id="' + id + '"'), id);
    assert.ok(read("graph.js").length > 0);
  });
test("The home and search description share the product positioning", () => {
  for (const [root, headline, category] of [
    [
      "/",
      "Connect what your system does to what you change.",
      "engineering knowledge",
    ],
    [
      "/pt-br/",
      "Conecte o que o sistema faz ao que você muda.",
      "conhecimento de engenharia",
    ],
  ]) {
    const html = read(root + "index.html");
    const title = html
      .match(/<h1>(.*?)<\/h1>/)[1]
      .replaceAll("<br>", " ")
      .replace(/<\/?em>/g, "");
    assert.equal(title, headline);
    const description = html.match(/name="description" content="([^"]+)"/)[1];
    assert.ok(description.includes(category));
    assert.ok(read("llms.txt").includes(description));
    for (const term of ["Spec", "Change", "Canvas", "MCP"])
      assert.ok(html.includes(term));
  }
});
