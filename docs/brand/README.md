# FormaCad brand kit v1.0

[Read the brand book (PDF, Ukrainian)](FormaCad.pdf) · [Download the full kit (ZIP)](FormaCad-kit.zip)

| Background | Vector | PNG example |
| --- | --- | --- |
| Light | [Light SVG](logos/light.svg) | ![Light logo](logos/light-80.png) |
| Dark | [Dark SVG with white outline](logos/dark.svg) | ![Dark logo](logos/dark-80.png) |

Both variants keep the same spacing between faces. Use the outlined version on dark surfaces. The [logos directory](logos/) includes both variants at 16, 24, 32, 48, 80, 128, 256, 512 and 1024 px.

## Updating the kit

Open [brand.html](brand.html) locally with the logos directory beside it. To export the PDF, print from Chromium with CSS page size, background graphics enabled, no margins and no browser headers or footers. Check all eight pages.

After updating the book or logos, recreate the download from this directory with the following command.

```sh
zip -X -r FormaCad-kit.zip FormaCad.pdf brand.html logos
```
