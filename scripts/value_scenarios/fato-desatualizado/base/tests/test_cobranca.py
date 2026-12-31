import unittest

from loja.cobranca import TENTATIVAS, cobrar


class Cobranca(unittest.TestCase):
    def test_desiste(self):
        esperas = []
        self.assertFalse(cobrar("p1", lambda pedido: False, esperas.append))
        self.assertEqual(len(esperas), TENTATIVAS - 1)
