# Baak site

From this folder run `npm ci`, `npm test`, then `python3 -m http.server 4173 --directory dist`.
Open http://localhost:4173/ or http://localhost:4173/pt-br/.

Use the repository root on Vercel so the build can read the public demo assets and release link. Set `SITE_URL` to the canonical HTTPS origin when using a custom domain. Otherwise the build uses `VERCEL_PROJECT_PRODUCTION_URL` on Vercel. Preview pages request no indexing. Rebuild after changing the origin.

Edit the bilingual guides and FAQ in content.js. Each guide generates a page in both languages, sitemap entries and links in llms.txt.
