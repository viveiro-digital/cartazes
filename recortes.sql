UPDATE posters SET year = 1976 + 20 * (CAST(id AS INTEGER) % 2);
UPDATE films SET year = 1976 + 20 * (CAST(id AS INTEGER) % 2);
UPDATE posters SET design = json_object('technique', CASE CAST(id AS INTEGER) % 3 WHEN 2 THEN 'still' ELSE 'colagem' END);
UPDATE posters SET design = '{"technique":"colagem","title_lettering":"mao","has_tagline":"present","layout":"retirado-do-vocabulario","manual_notes":{"layout":"Nota interna"}}', year = 1981 WHERE id = '0000001';
UPDATE films SET year = 1976 WHERE id IN ('0000001','0000002','0000003');
UPDATE posters SET design = '{"technique":"still","has_tagline":"absent","photo_treatment":"other"}' WHERE id = '0000002';
UPDATE posters SET design = '{"technique":"colagem"}' WHERE id = '0000003';
