# Environment file templates

- Root Python services host: copy repository `.env.production.example` to `.env`.
- Laravel host: copy `backend/.env.production.example` to `backend/.env`.
- Standalone AI host: use `ai-service/.env.production.example`.
- Vercel frontend: set only `WOLF_API_BASE_URL` as documented in `../vercel/ENVIRONMENT_VARIABLES.md`.

These files contain placeholders, not working credentials. Generate separate random secrets for each service. Keep database passwords, `APP_KEY`, API keys, AI tokens, signing keys and backup encryption keys in the hosting provider's secret/environment manager. Do not upload any real `.env` file to GitHub or Vercel frontend assets.
