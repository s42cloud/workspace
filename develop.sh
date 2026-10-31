#!/bin/bash

set -eu

if [[ ! -f .env.sh ]]; then
    echo "=> Creating empty .env.sh. Create an OpenID client on your Cloudron (redirect URI http://localhost:3000/auth/callback) and fill it in."
cat << 'EOF' > .env.sh
export OIDC_ISSUER_ORIGIN="https://my.DOMAIN.TLD/openid"
export OIDC_CLIENT_ID="YOUR_CLIENT_ID"
export OIDC_CLIENT_SECRET="YOUR_CLIENT_SECRET"
export CLOUDRON_API_ORIGIN="https://my.DOMAIN.TLD"
EOF
fi

echo "=> Using the following env"
cat .env.sh
source .env.sh

if [[ ! -d node_modules ]]; then
    npm install
fi

echo ""
echo "┌────────────────────────────────────────────────────────────┐"
echo "│ Frontend development                                       │"
echo "├────────────────────────────────────────────────────────────┤"
echo "│ Run a second terminal for hot reload frontend server:      │"
echo "│                                                            │"
echo "│ > cd frontend/                                             │"
echo "│ > npm run dev                                              │"
echo "│                                                            │"
echo "└────────────────────────────────────────────────────────────┘"
echo ""

echo "=> Start hub"
npm start
