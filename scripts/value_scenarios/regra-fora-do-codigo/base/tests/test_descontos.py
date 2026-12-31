import unittest

from loja.descontos import total


class Descontos(unittest.TestCase):
    def test_cupom(self):
        self.assertEqual(total([60, 40], cupom=20), 80)
