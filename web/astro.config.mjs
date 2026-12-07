import { defineConfig } from 'astro/config';

// tuvanakutar.com — static site built on GitHub Pages.
export default defineConfig({
  site: 'https://tuvanakutar.com',
  output: 'static',
  trailingSlash: 'ignore',
});
