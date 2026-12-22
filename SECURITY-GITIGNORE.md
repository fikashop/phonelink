# Git Security - Protected Files

This document lists what is **NOT** being pushed to GitHub to protect sensitive data.

## ✅ Protected Files (Ignored by Git)

### Secrets & Authentication
- `backend/data/.jwt_secret` - JWT signing secret
- `backend/data/top-admin-bootstrap.txt` - Admin bootstrap credentials
- All `.env` files (except `.env.example` templates)
- `*.pem`, `*.key`, `*.crt` - SSL/TLS certificates and private keys
- `*.jks`, `*.keystore` - Android signing keys
- `signing.properties`, `release.properties` - Android build secrets

### Database Files
- `backend/data/phonelink.db` - SQLite database
- `backend/data/*.db-wal` - Write-ahead log
- `backend/data/*.db-shm` - Shared memory files
- All files in `backend/data/` directory

### Build Artifacts & Dependencies
- `node_modules/` - All dependency folders
- `mobile/android/` - Generated Android native code
- `mobile/ios/` - Generated iOS native code (if present)
- `.expo/` - Expo cache and build artifacts
- `**/build/`, `**/.gradle/` - Gradle build outputs
- `mobile/releases/*.apk`, `*.aab` - Android app packages

### IDE & Editor Config
- `.vscode/` - VS Code settings
- `.idea/` - JetBrains IDE settings
- `.claude/` - Claude AI project settings
- `.freebuff/` - FreeBuff project data

### Backups & Temporary
- `phone-backup/` - Local backup directory
- `*.log` - Log files
- `*.tmp` - Temporary files

## 📋 What WILL Be Pushed

### Source Code
- All JavaScript/TypeScript source in `mobile/src/`, `backend/src/`, `web/`
- Mobile app configuration (`mobile/app.json`)
- Native module code in `mobile/modules/`

### Configuration Templates
- `backend/.env.example` - Environment template (no real secrets)
- `deploy/backend.env.example` - Deployment template
- Package configs: `package.json`, `tsconfig.json`

### Documentation
- `README.md`, `AGENTS.md`, `CLI.md`
- `deploy/VPS_DEPLOY.md` - Deployment guide
- `LICENSE`

### Infrastructure
- `deploy/caddy/` - Caddy configuration and deployment guide
- `deploy/VPS_DEPLOY.md` - PM2 + Caddy VPS deployment runbook
- `.env.example` / `ecosystem.config.cjs` - root config template + PM2 processes (real `.env` stays git-ignored)

### Assets
- `mobile/assets/` - App images and icons
- `web/` - Static HTML/CSS/JS dashboard

## 🔐 Before First Push Checklist

- [x] Root `.gitignore` configured
- [x] Backend `.gitignore` configured
- [x] Deploy `.gitignore` configured
- [x] IDE config files removed from staging
- [x] Verified no `.env` files will be pushed
- [x] Verified no database files will be pushed
- [x] Verified no secrets/keys will be pushed

## ⚠️ Important Notes

1. **Never commit real .env files** - Always use `.env.example` templates
2. **Keep signing keys offline** - Android/iOS signing keys must stay local
3. **Database is local-only** - Never push SQLite database files
4. **JWT secret regenerated** - Create new `.jwt_secret` on each deployment
5. **Admin passwords unique** - Each server should have unique admin credentials

## 🚀 Safe to Push Now

You can now safely push to GitHub. All sensitive data is protected by `.gitignore` files at:
- `/home/hp/Documents/project-z/phonelink/.gitignore` (root)
- `/home/hp/Documents/project-z/phonelink/backend/.gitignore`
- `/home/hp/Documents/project-z/phonelink/deploy/.gitignore`
