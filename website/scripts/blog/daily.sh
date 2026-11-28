#!/usr/bin/env bash
# UnionUser daily blog job. Runs on the site server via crontab.
# Suggested crontab (server timezone is Asia/Shanghai): 17 9 * * *
# Env file must define DEEPSEEK_API_KEY and BAIDU_PUSH_URL (see README notes).
set -euo pipefail

ROOT="${BLOG_SITE_ROOT:-/opt/union/keygate-site}"
ENV_FILE="${BLOG_ENV_FILE:-/etc/union-blog.env}"
TARGET="${BLOG_TARGET:-/opt/union/website}"
DEPS_VOLUME="${BLOG_DEPS_VOLUME:-union-blog-deps}"
IMAGE="${BLOG_NODE_IMAGE:-node:22-alpine}"

cd "$ROOT"
git pull --ff-only origin main || echo "[blog] git pull skipped"

run_node() {
  sudo docker run --rm \
    --env-file "$ENV_FILE" \
    -v "$ROOT:/repo" \
    -v "$DEPS_VOLUME:/repo/website/node_modules" \
    -w /repo/website \
    "$IMAGE" \
    sh -c "$1"
}

# 1. Generate today's article, then rebuild the static site.
run_node '
  set -e
  if [ ! -d node_modules/markdown-it ]; then
    npm ci --omit=dev --no-audit --no-fund --loglevel=error
  fi
  node scripts/blog/generate.mjs
  node build.mjs
'

# 2. Publish, keeping the existing site layout (rsync mirrors the fresh build).
sudo rsync -a --delete "$ROOT/website/site/" "$TARGET/"
sudo chmod -R a+rX "$TARGET"

# 3. Submit after publish so the URLs are already live. Failure must not fail the job.
run_node 'node scripts/blog/submit.mjs' || echo "[blog] submit failed"

# Container writes as root; hand generated files back to the repo owner.
sudo chown -R "$(id -u):$(id -g)" "$ROOT/website/content" "$ROOT/website/site" || true

# 4. Optionally persist generated content to the repo so local builds stay complete.
if [ "${BLOG_GIT_PUSH:-0}" = "1" ]; then
  git add website/content/blog
  git -c user.name="union-blog" -c user.email="blog@unionuser.com" \
    commit -m "blog: $(date -u +%F)" || true
  git push origin HEAD:main || echo "[blog] git push failed"
fi
