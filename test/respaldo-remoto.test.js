import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'respaldo-remoto-'));
process.env.DATA_DIR = tmp;
const { cifrarArchivo, descifrarArchivo, firmar, configRemota, enviarRespaldo, EXTENSION } = await import('../server/respaldo-remoto.js');

test('firma AWS Signature V4: ejemplo oficial de la documentación de Amazon S3 (GET Object)', () => {
  const h = firmar({
    metodo: 'GET', host: 'examplebucket.s3.amazonaws.com', ruta: '/test.txt', cabeceras: { Range: 'bytes=0-9' },
    hashCuerpo: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', region: 'us-east-1',
    accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', fecha: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
    + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
});

test('cifrado: el respaldo se recupera igual con la clave correcta y falla con otra o si se altera', async () => {
  const origen = path.join(tmp, 'base.db');
  const datos = crypto.randomBytes(300_000);
  fs.writeFileSync(origen, Buffer.concat([datos, Buffer.alloc(200_000, 7)]));
  const cifrado = path.join(tmp, 'base' + EXTENSION);
  await cifrarArchivo(origen, cifrado, 'una clave larga de prueba');
  const contenido = fs.readFileSync(cifrado);
  assert.equal(contenido.subarray(0, 4).toString(), 'JLR1');
  assert.ok(!contenido.includes(datos.subarray(0, 64)), 'el archivo cifrado no contiene los datos en claro');

  const recuperado = path.join(tmp, 'recuperado.db');
  await descifrarArchivo(cifrado, recuperado, 'una clave larga de prueba');
  assert.ok(fs.readFileSync(recuperado).equals(fs.readFileSync(origen)));

  await assert.rejects(descifrarArchivo(cifrado, path.join(tmp, 'mal.db'), 'otra clave cualquiera'), /clave no es correcta/);
  assert.ok(!fs.readdirSync(tmp).some((f) => f.startsWith('mal.db')), 'no deja archivos a medias');

  const alterado = Buffer.from(contenido);
  alterado[100] ^= 1;
  fs.writeFileSync(path.join(tmp, 'alterado'), alterado);
  await assert.rejects(descifrarArchivo(path.join(tmp, 'alterado'), path.join(tmp, 'alt.db'), 'una clave larga de prueba'), /clave no es correcta o el archivo está dañado/);
});

test('configuración: incompleta, clave corta y región deducida de la dirección', () => {
  assert.deepEqual(configRemota({}), { activo: false });
  assert.match(configRemota({ RESPALDO_S3_URL: 'https://x' }).error, /RESPALDO_S3_BUCKET/);
  const base = { RESPALDO_S3_URL: 's3.us-west-004.backblazeb2.com', RESPALDO_S3_BUCKET: 'b', RESPALDO_S3_ACCESS_KEY: 'a', RESPALDO_S3_SECRET_KEY: 's' };
  assert.match(configRemota({ ...base, RESPALDO_CLAVE: 'corta' }).error, /al menos 12/);
  const c = configRemota({ ...base, RESPALDO_CLAVE: 'suficientemente larga' });
  assert.equal(c.activo, true);
  assert.equal(c.region, 'us-west-004');
  assert.equal(c.origen, 'https://s3.us-west-004.backblazeb2.com');
  assert.equal(c.prefijo, 'jornada-libre/');
  assert.equal(configRemota({ ...base, RESPALDO_S3_URL: 'https://abc.r2.cloudflarestorage.com', RESPALDO_CLAVE: 'suficientemente larga' }).region, 'auto');
  assert.match(configRemota({ ...base, RESPALDO_S3_URL: 'http://ejemplo.com', RESPALDO_CLAVE: 'suficientemente larga' }).error, /https/);
});

test('envío: sube la copia cifrada con firma válida y conserva solo las más recientes', async () => {
  const objetos = new Map();
  const credenciales = { accessKey: 'CLAVEACCESO', secretKey: 'secreto/de+prueba' };
  const servidor = http.createServer(async (req, res) => {
    const trozos = [];
    for await (const t of req) trozos.push(t);
    const cuerpo = Buffer.concat(trozos);
    const u = new URL(req.url, 'http://x');
    // El servidor de prueba recalcula la firma con los datos recibidos, como lo haría el almacenamiento real
    const hash = crypto.createHash('sha256').update(cuerpo).digest('hex');
    const esperado = firmar({ metodo: req.method, host: req.headers.host, ruta: u.pathname, consulta: Object.fromEntries(u.searchParams),
      hashCuerpo: hash, region: 'auto', ...credenciales, fecha: new Date(req.headers['x-amz-date'].replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/, '$1-$2-$3T$4:$5:$6Z')) });
    if (req.headers['x-amz-content-sha256'] !== hash || req.headers.authorization !== esperado.authorization) {
      res.writeHead(403); return res.end('<Error><Code>SignatureDoesNotMatch</Code><Message>firma</Message></Error>');
    }
    const clave = decodeURIComponent(u.pathname.replace(/^\/cubeta\/?/, ''));
    if (req.method === 'PUT') { objetos.set(clave, cuerpo); res.writeHead(200); return res.end(); }
    if (req.method === 'DELETE') { objetos.delete(clave); res.writeHead(204); return res.end(); }
    if (req.method === 'GET') {
      const prefijo = u.searchParams.get('prefix') || '';
      const claves = [...objetos.keys(), 'otra-cosa/no-tocar.txt'].filter((k) => k.startsWith(prefijo));
      res.writeHead(200); return res.end(`<ListBucketResult>${claves.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    }
    res.writeHead(400); res.end();
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const env = { RESPALDO_S3_URL: `http://127.0.0.1:${servidor.address().port}`, RESPALDO_S3_BUCKET: 'cubeta',
    RESPALDO_S3_ACCESS_KEY: credenciales.accessKey, RESPALDO_S3_SECRET_KEY: credenciales.secretKey,
    RESPALDO_CLAVE: 'clave de la empresa 2027', RESPALDOS_REMOTOS_CONSERVAR: '2' };
  try {
    const c = configRemota(env);
    for (const dia of ['01', '02', '03']) {
      const local = path.join(tmp, `asistencia_2027-01-${dia}T09-00-00-000.db`);
      fs.writeFileSync(local, `base del dia ${dia}`);
      const r = await enviarRespaldo(local, c);
      assert.equal(r.archivo, `asistencia_2027-01-${dia}T09-00-00-000${EXTENSION}`);
    }
    assert.deepEqual([...objetos.keys()].sort(), [`jornada-libre/asistencia_2027-01-02T09-00-00-000${EXTENSION}`, `jornada-libre/asistencia_2027-01-03T09-00-00-000${EXTENSION}`]);
    const bajado = path.join(tmp, 'bajado' + EXTENSION);
    fs.writeFileSync(bajado, objetos.get(`jornada-libre/asistencia_2027-01-03T09-00-00-000${EXTENSION}`));
    await descifrarArchivo(bajado, path.join(tmp, 'bajado.db'), env.RESPALDO_CLAVE);
    assert.equal(fs.readFileSync(path.join(tmp, 'bajado.db'), 'utf8'), 'base del dia 03');
    assert.ok(!fs.readdirSync(tmp).some((f) => f.startsWith('.asistencia_')), 'no deja archivos temporales');

    // Con credenciales equivocadas el error explica qué respondió el almacenamiento
    const mala = configRemota({ ...env, RESPALDO_S3_SECRET_KEY: 'otra' });
    await assert.rejects(enviarRespaldo(path.join(tmp, 'asistencia_2027-01-03T09-00-00-000.db'), mala), /403 \(SignatureDoesNotMatch\)/);
  } finally {
    servidor.close();
  }
});
