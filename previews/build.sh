#!/bin/sh
# Cloudflare Pages runs this before each deploy. It always succeeds: without the
# images, the site still works and link previews show the event's logo.
cd "$(dirname "$0")" || exit 0

# Browsers keep app.js and style.css for hours, so give them a new address
# whenever they change. Only on Cloudflare, to leave index.html alone elsewhere.
if [ -n "$CF_PAGES" ]; then
  for file in app.js style.css; do
    version=$(sha256sum "../$file" | cut -c1-10)
    [ -n "$version" ] && sed -i "s|\"$file\"|\"$file?v=$version\"|" ../index.html
  done
fi

timeout 180 npm ci --no-audit --no-fund && timeout 180 node build.mjs || echo "Preview images were not made"
rm -rf node_modules # not part of the site
exit 0
