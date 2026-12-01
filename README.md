# FurnishDeck

**Paste a product link. Get a client-ready slide.**
Designed and built by **Beshoy Mesaha**.

FurnishDeck takes a link to a furniture product page from almost any store and gives you everything you need for a furnishing proposal:

- **Every product photo**: download one at a time, as a ZIP, or copy straight to the clipboard and paste into PowerPoint
- **Name, price, dimensions and specs**: editable, with one-click copy
- **The product page link**: so your client can buy the exact piece
- **The product's colours**: pulled from its main photo, so you can match finishes (click a colour to copy its hex code)
- **A ready PowerPoint deck**: a cover, one slide per piece with photos, price, details and a buy link, and a summary of pieces and prices

## How to use it

1. Copy a product page link (IKEA, Amazon, Shopify stores and most furniture sites work directly).
2. Paste it into FurnishDeck and click **Fetch product**. You can paste several links at once, one per line.
3. Tick the photos you want, edit the text, and click **Add to deck**.
4. Open **Deck**, give it a title and client name, then click **Download PowerPoint**.

### When a store blocks fetching: the browser button

Some stores (Jumia, Noon and others) block their pages from being read from outside. For those:

1. Show the bookmarks bar (`Ctrl` + `Shift` + `B`).
2. Drag the **FurnishDeck** tag from the site onto the bookmarks bar.
3. Open the product page in your browser and click **FurnishDeck** in the bar. The product opens in FurnishDeck.

## How it works

It's a static site with no server and no build step, hosted on GitHub Pages.

| Part | What it does |
| --- | --- |
| `assets/js/extractor.js` | Reads a product page: JSON-LD, Open Graph, microdata, Shopify product JSON, Amazon image data, galleries and spec tables. The same file powers the browser button. |
| `assets/js/app.js` | Fetching, the product cards, downloads, clipboard, colour extraction, and the PowerPoint export ([PptxGenJS](https://gitbrent.github.io/PptxGenJS/)). |
| [r.jina.ai](https://jina.ai/reader) | Opens the product page (including pages built with JavaScript) and returns its HTML. Free use allows about 20 links a minute. You can add your own key under **Advanced settings**. |
| [wsrv.nl](https://wsrv.nl) | Fallback image proxy for stores that don't allow cross-site image downloads. |

Everything you fetch, and your deck, are saved only in your own browser (localStorage).

## Run it locally

```bash
python -m http.server 5600
# open http://127.0.0.1:5600
```

---

FurnishDeck copies photos and details from the product page as they are. Check the price and dimensions on the store before you send a deck to a client.
