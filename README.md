# Brickyard Boarding Kennel

The public website and the staff admin for Brickyard Boarding Kennel in Billings, MT.

- **Website** (`/`): hours, boarding info and FAQ. It has an availability calendar, an online booking request form and a contact form.
- **Admin** (`/admin/`): a Today board (arrivals, departures, who's here, care checklist), a calendar, and the request inbox. It also covers clients and pets (vaccines, meds, photos, documents), messages and settings.

Everything is stored in a SQLite database on the server. The old site kept its data in each browser's local storage; see [Moving over from the old site](#moving-over-from-the-old-site).

## Layout

```
public/          the website and admin (plain HTML/CSS/JS, no build step)
server/          Node.js API + static server (Express, SQLite)
  src/           app code
  test/          API tests (npm test)
  scripts/       backup, demo data
deploy/          installer, updater, systemd unit, nginx config
```

## Run it locally

You need Node.js 22 or newer.

```bash
cd server
npm install
npm run demo   # optional: fill an empty database with sample clients and stays
npm run dev
```

Open http://localhost:3000 for the site and http://localhost:3000/admin/ for the admin.

On first start the server writes a one-time setup code to `server/data/SETUP_CODE.txt`. Enter it on the admin page to create the owner account.

Run the tests with `npm test`.

## Install on a server (Proxmox CT, Debian or Ubuntu)

As root on a fresh container:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/Jallison154/Brickyard-Boarding-Webpage/main/deploy/install.sh)
```

The installer:

- installs Node.js 22, nginx and git;
- clones the code to `/opt/brickyard`;
- keeps the data in `/var/lib/brickyard`;
- writes the settings to `/etc/brickyard/brickyard.env`;
- runs the app as the `brickyard` systemd service behind nginx on port 80;
- adds a daily database backup;
- prints the setup code at the end.

If the old static site is set up in nginx on the same machine, the installer turns it off.

**HTTPS:** once a domain points at the server, run:

```bash
apt install certbot python3-certbot-nginx && certbot --nginx -d yourdomain.com
```

Then set `SECURE_COOKIES=true` in `/etc/brickyard/brickyard.env` and run `systemctl restart brickyard`.

### Updating

```bash
sudo /opt/brickyard/deploy/update.sh
```

The update script:

- backs up the database first;
- pulls the latest code and reinstalls dependencies;
- restarts the app.

If the app doesn't come back up, it prints the exact rollback command.

### Useful commands

```bash
systemctl status brickyard                 # is it running?
journalctl -u brickyard -n 100             # recent logs
cd /opt/brickyard/server && sudo -u brickyard sh -c 'set -a; . /etc/brickyard/brickyard.env; set +a; npm run user -- list'
#   ...npm run user -- add <name> owner|staff   /   npm run user -- reset <name>
```

Backups are in `/var/lib/brickyard/backups`; the newest 30 are kept. Admin → Settings → Data & backup also has a full JSON export.

## Settings

Most settings live in **Admin → Settings**:

- business phone, email and address;
- the site announcement banner;
- dog and cat capacity;
- closed days and holidays;
- whether online requests are open;
- breed, food and medication lists;
- staff accounts.

Server settings go in `/etc/brickyard/brickyard.env` (or `server/.env` locally). See `server/.env.example`.

| Setting | What it does |
| --- | --- |
| `SITE_PREVIEW_PASSWORD` | Password-protects the public site while it's being finished. Leave it empty to go live. The admin is never blocked. |
| `SECURE_COOKIES` | Set to `true` once the site is on HTTPS. |
| `SMTP_*` | Optional email alerts for new requests and messages. Also set "Email new requests to" in Settings. |
| `TZ` | The kennel's time zone (default `America/Denver`). |

## How scheduling works

- A stay takes up the nights from drop-off to pick-up. A same-day stay counts for that one day.
- The same pet can't be booked twice for overlapping dates.
- Going over capacity, or a drop-off or pick-up on a closed day, gives a warning that staff can override.
- Online requests never book anything by themselves. They land in **Requests**, and staff approve them: approving matches the client to an existing one (or creates a new one) and makes the booking.
- The public calendar shows only "open / few spots / full / closed", never the actual numbers.

## Getting clients in (going from paper)

- **Quick add** (`/admin/#/quick-add`): a fast form for entering clients from memory or from paper cards. Only a family name and one pet are needed. You can photograph a paper card or vaccine record and it's saved with the client.
- **Update link** (`/update`): text or email this to clients. They fill in their own contact details, vet, pets and medications, and can attach photos of vaccine records. Each one shows up in **Requests**. Staff see exactly what will change, untick anything they don't want, and apply it. Nothing changes on file until then.
- **Clients → Needs info** lists everyone still missing a phone or email, pets, a rabies date or a vet.

## Moving over from the old site

The old admin saved clients, appointments and care logs in the browser it was used in. To bring them over:

1. Deploy the new site at the **same address** as the old one.
2. Sign in to the new admin **in the same browser** that was used for the old admin.
3. Go to **Settings → Data & backup → Import from the old admin**.

If that browser can't be used on the new address, the same section has a one-line snippet. Run it in the old site's browser console to download a file, then upload the file there. Import only once. If you try a second time, the admin warns you and asks you to confirm, because a second import adds a second copy of every client and stay.
