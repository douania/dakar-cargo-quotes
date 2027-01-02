/**
 * Prépare le texte à appliquer en ligne pour une migration de B1. N'exécute rien et n'ouvre aucune connexion.
 *   deno run --allow-read scripts/freight-guards-sql/preparer.ts 1 > demande.sql
 * Le corps du fichier publié n'est pas modifié. Dans sa transaction s'ajoutent : une attente courte, pour la migration 1 la
 * suspension des versions de fret export, puis l'inscription au registre. Tout est validé ensemble, ou rien ne l'est.
 */
import { createHash } from 'node:crypto';

const FILES = { 1: '20261106130000_freight_decision_guards', 2: '20261106140000_freight_decision_guards_strict' } as const;
const SUSPENSION = `-- Suspension des seules versions de fret export, dans la même transaction. La migration 2 la lève.
DO $suspension$ BEGIN
 UPDATE public.freight_version_gate SET suspended = true, reason = 'Intégration en cours : règle stricte pas encore active.', changed_at = now() WHERE singleton;
 IF NOT FOUND THEN RAISE EXCEPTION 'Interrupteur du fret export absent'; END IF;
END $suspension$;
`;

export function prepare(n: 1 | 2): string {
  const file = FILES[n], version = file.slice(0, 14), source = Deno.readTextFileSync(new URL(`../../supabase/migrations/${file}.sql`, import.meta.url)).replaceAll('\r\n', '\n'); // texte de Git, quel que soit le poste
  const parts = source.split(/^BEGIN;\n/m), end = '\nCOMMIT;\n';
  if (parts.length !== 2 || !source.endsWith(end) || source.split(end).length !== 2 || source.includes('$source$') || source.includes('\r')) throw new Error(`Forme inattendue : ${file}`);
  const [head, body] = parts;
  return `${head}BEGIN;\nSET LOCAL lock_timeout = '5s';\n${body.slice(0, -end.length)}\n${n === 1 ? SUSPENSION : ''}-- Registre. L'empreinte arrête tout si un caractère a changé pendant la transmission.
INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES ('${version}', '${file.slice(15)}', ARRAY[$source$${source}$source$]);
DO $registre$ BEGIN
 IF (SELECT md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE version = '${version}') IS DISTINCT FROM '${createHash('md5').update(source).digest('hex')}' THEN RAISE EXCEPTION 'Texte altéré pendant la transmission'; END IF;
END $registre$;
COMMIT;
`;
}

if (import.meta.main) {
  const n = Number(Deno.args[0]); if (n !== 1 && n !== 2) throw new Error('Indiquer 1 ou 2.');
  await Deno.stdout.write(new TextEncoder().encode(prepare(n)));
}
