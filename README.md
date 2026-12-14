# SPMB SMP Xaverius Metro — source project

This repository contains the application source code prepared as a clean starting point for the school's new project.

## Important setup notes

- The original database backup files were intentionally excluded from this source archive because they may contain personal data.
- Firebase configuration values in `firebase-applet-config.json` are placeholders. Configure a new school-owned Firebase project before enabling Firebase features.
- Never commit `.env` files, API secrets, service-account JSON files, private keys, or applicant data.
- The current source still contains PostgreSQL-oriented backend modules. Google Sheets is **not yet** the primary database; that requires a deliberate backend/repository migration and testing before deployment.
- Do not connect production applicant records until authentication, authorization, backups, and data-integrity tests have passed.

## Development

See `package.json` for the project scripts. Configure required secrets through the hosting platform's secret manager, not in source files.
