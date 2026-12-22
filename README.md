# PrintFree

PrintFree lets a print shop create an owner account, share a shop-specific QR code, and manage customer print requests from a browser dashboard.

## Run locally

Requires Node.js 20 or newer.

```powershell
npm install
Copy-Item .env.example .env
npm start
```

Open `http://localhost:5000` to register a shop or sign in. The local JSON store is created in `data/store.json`; customer files are saved in `uploads`.

To let customers scan the QR code on phones connected to the same Wi-Fi, set `PUBLIC_BASE_URL` in `.env` to the computer's LAN address, such as `http://192.168.1.8:5000`, then restart the server. Allow port 5000 through Windows Firewall if prompted. For an internet-facing deployment, use HTTPS and set `PUBLIC_BASE_URL` to the public site URL.

## Deploy to Render

The included `render.yaml` configures a Node web service and a persistent disk for the shop database and customer uploads. The persistent disk and Render web service require a paid Render plan. To deploy:

1. Push this project to an empty GitHub repository.
2. In Render, choose **New → Blueprint**, connect that repository, and apply the `render.yaml` configuration.
3. Wait for the service to become live, then open its `onrender.com` URL and create your shop account. Render's external URL is used automatically for shop QR codes.
4. Keep the Render disk attached. It stores `data/store.json` and uploaded files across deployments.

The health endpoint is `/api/health`. For production, keep HTTPS enabled and do not commit `.env`, `data`, or `uploads`.

## Customer and shop workflows

- Shop owners register with a shop name, email, and password, then sign in to a private dashboard.
- Each shop gets a QR code and shareable upload link. The QR opens the customer page for that shop.
- Customers can upload one PDF, JPG, or PNG (up to 25 MB), select 1–100 copies, paper size, color mode, and single- or double-sided printing, and include optional contact details and notes.
- Owners can review and approve or decline jobs, open an uploaded file in a print preview, and track approved, printing, and completed jobs.
- Uploaded files are only available to the matching shop's signed-in owner. Passwords are stored as salted scrypt hashes; sessions use an HttpOnly cookie.

The browser opens the print dialog; it does not silently print. Shop and job records use a local JSON file and uploaded files remain on disk, so this setup is intended for a single-server MVP. Back up `data` and `uploads`, and use HTTPS, a managed database, automated file-retention controls, and account-recovery workflows before deploying for production.

Run the API and workflow tests with:

```powershell
npm test
```
