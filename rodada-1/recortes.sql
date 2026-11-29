UPDATE films SET year = 1976 + 20 * (CAST(id AS INTEGER) % 2);
UPDATE posters SET year = 1976 + 20 * (CAST(id AS INTEGER) % 2);
UPDATE posters SET design = json_object(
  'technique', CASE CAST(id AS INTEGER) % 3 WHEN 2 THEN 'still' ELSE 'colagem' END,
  'title_lettering', CASE CAST(id AS INTEGER) % 7 WHEN 0 THEN 'mao' ELSE 'catalogo' END,
  'title_type_class', CASE CAST(id AS INTEGER) % 4 WHEN 0 THEN 'serifada' ELSE 'sem-serifa' END,
  'title_treatment', CASE CAST(id AS INTEGER) % 9 WHEN 0 THEN 'contorno' ELSE 'chapado' END,
  'focal_element', CASE CAST(id AS INTEGER) % 5 WHEN 0 THEN 'rosto' ELSE 'cena' END,
  'has_tagline', CASE CAST(id AS INTEGER) % 5 WHEN 0 THEN 'present' ELSE 'absent' END,
  'has_billing_block', CASE CAST(id AS INTEGER) % 6 WHEN 0 THEN 'present' ELSE 'absent' END,
  'has_festival_laurels', CASE CAST(id AS INTEGER) % 11 WHEN 0 THEN 'present' ELSE 'absent' END,
  'has_distributor_logo', CASE CAST(id AS INTEGER) % 12 WHEN 0 THEN 'present' ELSE 'absent' END,
  'has_rating_stamp', CASE CAST(id AS INTEGER) % 17 WHEN 0 THEN 'present' ELSE 'absent' END
);
UPDATE posters SET design = json_set(design, '$.title_lettering', 'mao', '$.has_tagline', 'present',
  '$.layout', 'retirado-do-vocabulario', '$.manual_notes.layout', 'Nota interna'), year = 1981 WHERE id = '0000001';
UPDATE films SET year = 1976 WHERE id IN ('0000001','0000002','0000003');
UPDATE posters SET design = json_set(design, '$.photo_treatment', 'other') WHERE id = '0000002';
