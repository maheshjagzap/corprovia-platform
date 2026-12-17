# Documentation

- requirements/ - master product requirements document for CorpRovia overall.
- prd/ - one folder per module. Company Admin PRD in prd/company-admin (docx + prd-extract.txt). driver-app, employee-app and platform-owner folders hold their PRDs when they arrive; employee-app and platform-owner have no application code until then.
- architecture/ - system, data and security design notes, including gps-retention.md (partition/archive plan; retention period tracked by ADR-004).
- decisions/ - ADRs. ADR-001..ADR-008 capture the open decisions from Admin PRD section 20.2 as the first records.
- qa/ - manual QA scenarios and acceptance-company-admin.md tracing ADM-001..ADM-016 to evidence.
- runbooks/ - production operations, monitoring, backup/recovery and retention procedures.
