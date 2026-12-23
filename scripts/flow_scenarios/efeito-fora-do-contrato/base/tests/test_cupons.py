import unittest

from loja.cupons import aplicar


class Desconto(unittest.TestCase):
    def test_aplica_o_desconto(self):
        self.assertEqual(aplicar("PROMO10", "ana", 100), 90)

    def test_recusa_cupom_desconhecido(self):
        with self.assertRaises(ValueError):
            aplicar("NADA", "ana", 100)


if __name__ == "__main__":
    unittest.main()
