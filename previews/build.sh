#!/bin/sh
# Cloudflare Pages runs this before each deploy. It always succeeds: without the
# images, the site still works and link previews show the event's logo.
cd "$(dirname "$0")" || exit 0
timeout 180 npm ci --no-audit --no-fund && timeout 180 node build.mjs || echo "Preview images were not made"
rm -rf node_modules # not part of the site
exit 0
