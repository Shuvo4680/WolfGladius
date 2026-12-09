# WolfGladius — Presentation Demo Runbook (No Docker)

## Before the presentation
- Confirm the Vercel frontend points to the real HTTPS API domain in `frontend/config.js`.
- Confirm the API domain certificate is valid and Vercel's exact origin is in Laravel `FRONTEND_URL` and `VERCEL_FRONTEND_URL`.
- Confirm all five systemd services are active.
- Confirm MySQL migrations are complete and at least one Admin account exists.
- Use synthetic requirements and synthetic SQL data only. Never upload real customer PII.
- Use a staging site you own or are explicitly authorized to test. Do not scan a third-party site without written permission.
- Confirm the LLM provider key is configured, or disclose that the demo uses the local/fallback path.

## Recommended 7–10 minute flow
1. Login as Admin and show the dashboard.
2. Create a project and add 2–3 sample requirements.
3. Generate AI test drafts; show that they remain pending until human approval.
4. Approve a draft and show the requirement-test link / RTM coverage.
5. Run a PII scan on the supplied synthetic SQL sample; show detected types and masked output.
6. Show a risk/readiness summary and the explicit missing score components.
7. Generate a report and open its verification page.
8. Show Arena service health and backup status. If MySQL backup has not been rehearsed, describe the encrypted backup implementation as prepared but not production-certified.
9. If a staging target is available and authorized, run the constrained Playwright test; otherwise show the Runner health endpoint and clearly state that browser execution is pending.

## Do not claim these unless you have live evidence
- 50 concurrent users under 2 seconds.
- Successful production Playwright browser execution.
- OpenAPI-generated tests fully executed and linked to RTM.
- NFR extraction and user-confirmed k6 workflow complete.
- MySQL isolated restore test completed.
- Production high availability / database replica.
- Full PDF architecture compliance (Docker, Redis, MySQL replica are not part of the no-Docker deployment).

## Quick health checks on the VPS
```bash
sudo systemctl --no-pager --full status wolfgladius-ai wolfgladius-arena \
  wolfgladius-runner wolfgladius-gateway wolfgladius-laravel
curl -fsS https://api.<your-domain>/health
curl -fsS https://api.<your-domain>/api/ai-health -H 'X-API-Key: <GATEWAY_API_KEY>'
```

## Important
This runbook is a presentation plan, not proof that a live VPS, DNS, TLS, Vercel project, database or SMTP account has been configured. Record actual test outcomes during deployment.
