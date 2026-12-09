# Database schema

The migrations in `backend/database/migrations` target MySQL 8 / compatible MariaDB and use `utf8mb4`.

| Table | Main columns | Relationship / purpose |
|---|---|---|
| `tenants` | `id,name,weights` | Workspace boundary; score weights are tenant-specific JSON |
| `users` | `tenant_id,name,email,password,role` | Workspace members; email globally unique; role enum Admin/QA/Viewer |
| `personal_access_tokens` | Sanctum token fields | Hashed bearer credentials for API access |
| `password_reset_tokens` | `email,token,created_at` | Laravel password broker support |
| `projects` | `tenant_id,created_by,name,description,status` | Tenant-owned project |
| `requirements` | `project_id,code,type,module,priority,title,text,source` | Requirement records; unique code per project |
| `test_cases` | `project_id,code,title,origin,status,module,steps,expected,last_result,reviewed_by,...` | Test cases; JSON steps; review and execution summary |
| `requirement_test_links` | `project_id,requirement_id,test_id,similarity,status,origin` | RTM links; unique requirement/test pair |
| `test_executions` | `project_id,test_id,result,duration_ms,runner,executed_by` | Historical execution records |
| `reports` | `tenant_id,project_id,created_by,name,format,status,file_path,sha256,signature,algorithm,signing_key_id,signed_at` | Private export and per-report verification material |
| `audit_logs` | `tenant_id,user_id,user_name,action,entity_type,entity_id,entity,details,old_values,new_values,ip,user_agent,request_id,created_at` | Append-only history; no update/delete API |

Foreign keys cascade child records with project/tenant deletion where appropriate. Reviewer/executor/creator user references use `nullOnDelete` where historical records should remain. Audit rows retain `user_name` snapshots even if a user account is later removed.

## Tenant boundary

`tenant_id` exists on tenants' immediate resources (`users`, `projects`, `reports`, `audit_logs`). All project child resources carry `project_id` and are scoped through their parent project's `tenant_id`. API queries derive tenant context from the authenticated `User`; the client cannot choose or override it.

## Report integrity

Report file bytes are stored in the private `reports` disk. The report row stores SHA-256, a detached ECDSA signature and the fingerprint of its verification key. The signing private key and a fingerprint-addressed public-key registry are stored separately under `storage/app/private/keys`; neither is placed in the database, public directory or source control. Keep the registry files during key rotation.
