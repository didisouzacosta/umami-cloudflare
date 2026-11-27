// Aplica as migrations do Umami no Postgres antes do deploy, se houver uma URL direta do banco.
//
// No Workers o Umami não roda migrations sozinho (sem disco nem Prisma CLI). Este passo roda na
// máquina de quem publica, ou no build da Cloudflare (Workers Builds), com a URL direta em
// DIRECT_DATABASE_URL (variável de build, nunca segredo do Worker). Sem ela, só avisa e segue.
import { execSync } from 'node:child_process';

const url = process.env.DIRECT_DATABASE_URL;

if (!url) {
  console.log('[migrate] DIRECT_DATABASE_URL não definida: migrations não aplicadas (README, "Migrations").');
  process.exit(0);
}

console.log('[migrate] aplicando as migrations do Umami...');
execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
