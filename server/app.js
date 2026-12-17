import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { config } from './config.js';
import { cargarSesion, protegerCsrf } from './auth.js';
import { ErrorHttp } from './http.js';
import rutasAuth from './routes/auth.js';
import rutasChecadas from './routes/checadas.js';
import rutasCatalogos from './routes/catalogos.js';
import rutasCorrecciones from './routes/correcciones.js';
import rutasReportes from './routes/reportes.js';
import rutasAdmin from './routes/admin.js';
import rutasIdentidad from './routes/identidad.js';

export function crearApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // Leaflet posiciona elementos con atributos style
        imgSrc: ["'self'", 'data:', 'https://*.tile.openstreetmap.org'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", 'https://nominatim.openstreetmap.org'], // buscador de direcciones al dibujar centros
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.cookieSegura ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: config.cookieSegura ? { maxAge: 31536000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false,
    // Los mosaicos de OpenStreetMap exigen saber desde qué sitio se piden (solo se envía el dominio, nunca la ruta).
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use((req, res, next) => {
    res.set('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()');
    next();
  });

  // ---------- API ----------
  const api = express.Router();
  api.use(express.json({ limit: '600kb' }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(cargarSesion);
  api.use(protegerCsrf);
  api.use(rutasAuth, rutasIdentidad, rutasChecadas, rutasCatalogos, rutasCorrecciones, rutasReportes, rutasAdmin);
  api.use((req, res) => res.status(404).json({ error: 'Recurso no encontrado.' }));
  // eslint-disable-next-line no-unused-vars
  api.use((err, req, res, next) => {
    if (err instanceof ErrorHttp) return res.status(err.status).json({ error: err.message, ...(err.codigo ? { codigo: err.codigo } : {}) });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Solicitud mal formada.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'La solicitud es demasiado grande.' });
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });
  app.use('/api', api);

  // ---------- Archivos estáticos ----------
  const estatico = { maxAge: '1h', index: false };
  app.use('/vendor/leaflet', express.static(path.join(config.raiz, 'node_modules', 'leaflet', 'dist'), estatico));
  app.use('/vendor/inter', express.static(path.join(config.raiz, 'node_modules', '@fontsource-variable', 'inter', 'files'), estatico));
  app.use(express.static(path.join(config.raiz, 'public'), { ...estatico, maxAge: 0 }));
  // SPA: cualquier otra ruta devuelve la aplicación
  app.get(/^\/(?!api|vendor).*/, (req, res) => res.sendFile(path.join(config.raiz, 'public', 'index.html')));
  // Errores fuera de /api (por ejemplo, una dirección mal formada): sin detalles internos, aunque no se use NODE_ENV=production
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).type('text/plain').send(status === 500 ? 'Error interno del servidor.' : 'Solicitud no válida.');
  });
  return app;
}
