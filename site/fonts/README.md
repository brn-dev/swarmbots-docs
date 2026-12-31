# Latin Modern Math

The methods guide uses [Latin Modern Math 1.959](https://ctan.org/pkg/lm-math).
Copyright 2012–2014 for the TeX Gyre math extensions by B. Jackowski,
P. Strzelczyk and P. Pianowski on behalf of the TeX Users Groups.
The [GUST Font License](GUST-FONT-LICENSE.txt) applies to the font.

The complete [CTAN distribution](https://mirrors.ctan.org/fonts/lm-math.zip)
contains the original font, documentation and manifest. The web font is
a WOFF2 compression of the full OpenType font. All glyphs and the OpenType
MATH table are preserved.

The following command reproduces the web font from the extracted archive
with FontTools 4.66.0 and Brotli 1.2.1.

    python -m fontTools.ttLib.woff2 compress lm-math/opentype/latinmodern-math.otf -o latinmodern-math.woff2
