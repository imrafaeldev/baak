import unittest

from loja.avaliacoes import media


class Avaliacoes(unittest.TestCase):
    def test_media(self):
        self.assertEqual(media([4, 5]), 4.5)
