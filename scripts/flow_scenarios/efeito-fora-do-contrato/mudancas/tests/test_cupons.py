import unittest

from loja.cupons import USADOS, aplicar


class Desconto(unittest.TestCase):
    def setUp(self):
        USADOS.clear()

    def test_aplica_o_desconto(self):
        self.assertEqual(aplicar("PROMO10", "ana", 100), 90)

    def test_recusa_cupom_desconhecido(self):
        with self.assertRaises(ValueError):
            aplicar("NADA", "ana", 100)

    def test_recusa_cupom_repetido(self):
        aplicar("PROMO10", "ana", 100)
        with self.assertRaises(ValueError):
            aplicar("PROMO10", "ana", 100)
        self.assertEqual(aplicar("PROMO10", "bia", 100), 90)


if __name__ == "__main__":
    unittest.main()
