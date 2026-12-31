import unittest

from loja.frete import frete


class Frete(unittest.TestCase):
    def test_preco(self):
        self.assertEqual(frete("01000-000", 2, lambda cep, peso: 10 * peso), 20)
