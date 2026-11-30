import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { archiveSchema, schemaVersion } from '@cartazes/publication';

export function datasetFixture(dir: string) {
  const ancine = join(dir, 'ancine');
  mkdirSync(ancine);
  const write = (file: string, text: string) => writeFileSync(join(ancine, file), text + '\n');
  const cpb = 'B0000000000012';
  const works = 'obras-nao-pub-brasileiras-2026.csv';
  write(works, 'CPB;TITULO_ORIGINAL;TIPO_OBRA;ORGANIZACAO_TEMPORAL;ANO_PRODUCAO_INICIAL;DURACAO_TOTAL_MINUTOS\n'
    + cpb + ';CANÇÃO DE AÇÚCAR;FICÇÃO;NÃO SERIADA;2009;80\n'
    + 'B0000000000099;ÓRBITA;ANIMAÇÃO;NÃO SERIADA;;8');
  execFileSync('zip', ['-q', 'obras-nao-pub-brasileiras-csv.zip', works], { cwd: ancine });
  rmSync(join(ancine, works));
  write('diretores-de-obras-nao-publicitarias-brasileiras.csv', 'CPB;DIRETOR\n' + cpb + ';ANA CUNHA\nB0000000000099;*****');
  write('paises-de-origem-das-obras-nao-publicitarias-brasileiras.csv', 'CPB;PAIS_ORIGEM\n'
    + cpb + ';PORTUGAL\n' + cpb + ';BRASIL\nB0000000000099;BRASIL');
  write('lancamentos-comerciais-por-distribuidoras.csv', 'CPB_ROE;DATA_LANCAMENTO_OBRA;RAZAO_SOCIAL_DISTRIBUIDORA;CNPJ_DISTRIBUIDORA\n'
    + cpb + ';01/05/2009;Distribuição Açúcar;CNPJ_PRIVADO\n'
    + cpb + ';02/05/2030;Futura;CNPJ_PRIVADO');
  const wiki = join(dir, 'wiki.json');
  writeFileSync(wiki, JSON.stringify({ results: { bindings: [
    { film: { value: 'https://www.wikidata.org/entity/Q12' }, title: { value: 'Canção de Açúcar' },
      date: { value: '2009-01-01T00:00:00Z' }, director: { value: 'Q111' },
      directorLabel: { value: 'Ana Cunha' }, tmdb: { value: '4321' } },
    { film: { value: 'https://www.wikidata.org/entity/Q13' }, title: { value: 'Canção de Açúcar' },
      date: { value: '2009-01-01T00:00:00Z' }, director: { value: 'Q112' },
      directorLabel: { value: 'Ana Pessoa' } },
  ] } }));
  const archive = join(dir, 'archive.sqlite');
  const db = new DatabaseSync(archive);
  db.exec(`
    CREATE TABLE archive_metadata (schema_version INTEGER NOT NULL);
    INSERT INTO archive_metadata VALUES (${schemaVersion});
    ${Object.entries(archiveSchema).map(([table, schema]) => `CREATE TABLE ${table} (${schema});`).join('\n')}
    INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors)
      VALUES ('internal-film','00000ab','cancao','TMDB_API_PAYLOAD','teste',2009,'["DIRETOR_API"]'),
      ('internal-confirmed','00000cd','luz','Luz na Peça','luz na peca',1972,'["Bia Luz"]');
    INSERT INTO external_ids (id, film_id, source, external_id, snapshot) VALUES
      ('a','internal-film','ancine','${cpb}','TMDB_API_PAYLOAD'), ('b','internal-film','wikidata','Q12',NULL),
      ('c','internal-film','tmdb','7654321','TMDB_API_PAYLOAD');
    INSERT INTO posters (id, film_id, public_id, is_primary, editorial_status, is_test, caption, rights_statement, design) VALUES
      ('ok','internal-film',NULL,1,'published',0,'Peça sintética','CNE','{"manual_notes":{"x":"NOTA_PRIVADA"}}'),
      ('ok-extra','internal-film','00000cc',0,'published',0,'Cartaz adicional','InC','{}'),
      ('confirmed','internal-confirmed',NULL,1,'published',0,'Conferência na peça','CNE','{}'),
      ('draft','internal-film','DRAFT_MARKER',0,'in_review',0,NULL,NULL,NULL),
      ('test','internal-film','TEST_MARKER',0,'published',1,NULL,NULL,NULL),
      ('pending','internal-film','PENDING_MARKER',0,'published',0,NULL,NULL,NULL),
      ('withdrawn','internal-film','WITHDRAWN_MARKER',0,'published',0,NULL,NULL,NULL),
      ('restricted','internal-film','RESTRICTED_MARKER',0,'published',0,NULL,NULL,NULL);
    INSERT INTO reproductions (id, poster_id, is_displayed, image_status, master, derivatives, color)
      SELECT id || '-image', id, 1, CASE id WHEN 'pending' THEN 'pending' ELSE 'ready' END,
        'MATRIZ_PRIVADA','DERIVADO_PRIVADO','{"palette":[{"hex":"#000000","proportion":1,"oklab":[0,0,0]}],"design_reviewed":true}'
      FROM posters;
    CREATE TABLE withdrawal_notices (public_id TEXT, kind TEXT, slug TEXT, at TEXT);
    INSERT INTO withdrawal_notices VALUES ('WITHDRAWN_MARKER', 'additional_poster', 'cancao', '2026-11-29');
    INSERT INTO agents (id, public_id, name) VALUES ('agent','00000xy','Ateliê Azul');
    INSERT INTO credits (id, poster_id, agent_id, name_as_recorded, role, attribution_source, certainty)
      VALUES ('credit','ok','agent','Ateliê Azul','design','Ficha','recorded');
    INSERT INTO sources (id, poster_id, reproduction_id, kind, name, url, uses, provenance) VALUES
      ('source','ok',NULL,'archive','Acervo Sintético','https://example.org/arquivo?segredo=URL_PRIVADA','["identification"]','unknown'),
      ('restrict',NULL,'restricted-image','database','Fonte indireta','https://example.org/payload','[]','tmdb_api'),
      ('drop','ok',NULL,'database','The Movie Database','https://example.org/TMDB_API_PAYLOAD','[]','unknown'),
      ('personal','ok',NULL,'personal_collection','NOME_PRIVADO','https://drive.google.com/file/d/DRIVE_PRIVADO/view','[]','unknown'),
      ('shared','ok',NULL,'institution_catalog','Acervo compartilhado','https://www.dropbox.com/s/DROPBOX_PRIVADO/arquivo','[]','unknown'),
      ('signed','ok',NULL,'institution_catalog','Acervo com assinatura','https://example.org/PATH_PRIVADO?sig=SEGREDO','[]','unknown');
    UPDATE sources SET identifier = 'IDENTIFICADOR_PRIVADO' WHERE id = 'personal';
  `);
  db.close();
  const confirmed = join(dir, 'confirmed.json');
  writeFileSync(confirmed, JSON.stringify([{ public_id: '00000cd', title: 'Luz na Peça', year: 1972, directors: ['Bia Luz'] }]));
  return { ancine, wiki, archive, confirmed, cpb };
}
