Environment layout.

- dev, staging and production each run a separate Supabase project with its own credentials and anon keys; service-role keys exist only in Edge Function runtime and CI.
- Google Maps keys are separate per platform (web / Android / iOS) and restricted by API and bundle/origin; quotas and billing alarms configured per project.
- Secrets are environment variables; nothing secret is committed. .env.example files in each app list required variables.
