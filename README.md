# Pi setup

Shareable Pi configuration for this machine.

## What is tracked

- `agent/settings.json` — global Pi settings
- `agent/extensions/` — custom global extensions
- `agent/skills/`, `agent/prompts/`, `agent/themes/` — shareable resources, if added
- `PRODUCT.md` — local product/design context

## What is intentionally not tracked

- `agent/auth.json` — credentials/login tokens
- `agent/sessions/` — private conversation history
- `agent/models-store.json` — model catalogue cache
- `agent/bin/`, `agent/npm/`, `agent/git/` — machine-local installs/caches
- `agent/trust.json` — machine/project-local trust decisions

## First-time setup on a new machine

```bash
# Install Pi if needed
npm install -g --ignore-scripts @earendil-works/pi-coding-agent

# Clone this repo as ~/.pi
git clone git@github.com:faizmokh/piconf.git ~/.pi

cd ~/.pi
./bootstrap.sh

# Then authenticate locally; credentials are not stored in git
pi
# inside pi: /login
```

If `~/.pi` already exists on the target machine, back it up first:

```bash
mv ~/.pi ~/.pi.backup.$(date +%Y%m%d-%H%M%S)
git clone git@github.com:faizmokh/piconf.git ~/.pi
cd ~/.pi && ./bootstrap.sh
```

## Publishing this machine's setup

```bash
cd ~/.pi
git init
git add .
git commit -m "Share Pi setup"

git remote add origin git@github.com:faizmokh/piconf.git
git branch -M main
git push -u origin main
```

Keep the repository private unless you have audited all extensions/resources for sensitive information.
