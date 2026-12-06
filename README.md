# home-assistant-blueprints
My blueprints for Home Assistant

## How to use

Clone this repository once inside your Home Assistant configuration folder and link the blueprints you want: updating them later is just a `git pull`.

Open a shell on your Home Assistant server, for example with the "Terminal & SSH" or "Studio Code Server" add-on, and move to the configuration folder (`/config`, or `/homeassistant` in some add-ons). Then:

```bash
git clone https://github.com/VenomAV/home-assistant-blueprints.git git_repositories/home-assistant-blueprints
mkdir -p blueprints/automation/venom
cd blueprints/automation/venom
ln -s ../../../git_repositories/home-assistant-blueprints/automation/camera_telegram_notifications.yaml .
```

Repeat the last command for each blueprint you want to use. `venom` is just a folder name: pick whatever you like.

Script blueprints, such as `light_path.yaml`, live in the `script` folder and go in `blueprints/script/venom` instead:

```bash
mkdir -p blueprints/script/venom
cd blueprints/script/venom
ln -s ../../../git_repositories/home-assistant-blueprints/script/light_path.yaml .
```

Two things to keep in mind:

- **Link each file, not the folder.** Home Assistant lists blueprint files that are symlinks, but it does not follow a symlinked folder.
- **Keep the links relative.** The configuration folder is `/config` for Home Assistant itself but can be mounted under a different path in add-ons, so an absolute link created from an add-on may point nowhere.

## How to update

```bash
git -C git_repositories/home-assistant-blueprints pull
```

Then reload the automations and the scripts (Developer tools → YAML) so they pick up the new version of the blueprints.
