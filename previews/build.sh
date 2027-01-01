#!/bin/sh
# Cloudflare Pages runs this before each deploy.
cd "$(dirname "$0")" || exit 1

# Without the list the site would be empty, so stop the deploy and keep the
# current site up.
node make-index.mjs || exit 1

# Browsers keep app.js and style.css for hours, so give them a new address
# whenever they change. Only on Cloudflare, to leave index.html alone elsewhere.
if [ -n "$CF_PAGES" ]; then
  for file in app.js style.css; do
    version=$(sha256sum "../$file" | cut -c1-10)
    [ -n "$version" ] && sed -i "s|\"$file\"|\"$file?v=$version\"|" ../index.html
  done
fi

# The site works without the images. Link previews then show the event's logo.
timeout 180 npm ci --no-audit --no-fund && timeout 180 node build.mjs || echo "Preview images were not made"
rm -rf node_modules # not part of the site
exit 0
