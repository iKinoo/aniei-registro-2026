import NextAuth from "next-auth";
import { authConfig } from "./auth.config";
import { NextResponse } from "next/server";
import { estaEnMantenimiento } from "@/shared/maintenance/estadoMantenimiento";

const { auth } = NextAuth(authConfig);

const PAGINA_MANTENIMIENTO = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<title>Mantenimiento - ANIEI 2026</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif}
  main{max-width:32rem;padding:2rem;text-align:center}
  h1{font-size:1.5rem;margin:0 0 .75rem}
  p{line-height:1.6;color:#94a3b8;margin:.5rem 0}
  a{color:#a5b4fc}
</style>
</head>
<body>
<main>
  <h1>Servicio en mantenimiento</h1>
  <p>Estamos realizando una operación sobre la base de datos. El sitio volverá a estar disponible en breve.</p>
  <p>Si eres administrador, entra a <a href="/cpanel/configuracion">Configuración</a> para reintentar la importación.</p>
</main>
</body>
</html>`;

function respuestaMantenimiento(request: Request): NextResponse {
  if (new URL(request.url).pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: 'El servicio está en mantenimiento por una operación de base de datos. Inténtalo de nuevo en unos minutos.' },
      { status: 503, headers: { 'Retry-After': '30', 'Cache-Control': 'no-store' } },
    );
  }
  return new NextResponse(PAGINA_MANTENIMIENTO, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Retry-After': '30',
      'Cache-Control': 'no-store',
    },
  });
}

export default auth((req) => {
  const isLoggedIn = !!req.auth?.user?.folioRegistro;
  const { pathname } = req.nextUrl;
  const role = req.auth?.user?.role?.toUpperCase();

  const isAuthRoute = pathname.startsWith('/login');
  const isCpanelRoute = pathname.startsWith('/cpanel');
  const isPerfilRoute = pathname.startsWith('/perfil');
  const isRegistroRoute = pathname.startsWith('/registro');
  const isActividadesRoute = pathname.startsWith('/actividades');

  if (estaEnMantenimiento()) {
    const esConfiguracion = pathname === '/cpanel/configuracion' || pathname.startsWith('/cpanel/configuracion/');
    const esLectura = req.method === 'GET' || req.method === 'HEAD';
    const permitido = (esConfiguracion && esLectura) || pathname === '/login' || pathname === '/logout';
    if (!permitido) {
      return respuestaMantenimiento(req);
    }
  }

  if (isAuthRoute) {
    if (isLoggedIn) {
      if (estaEnMantenimiento()) {
        if (role === 'ADMIN') {
          return NextResponse.redirect(new URL('/cpanel/configuracion', req.nextUrl));
        }
        return NextResponse.next();
      }
      if (role === 'ADMIN') {
        return NextResponse.redirect(new URL('/cpanel/usuarios', req.nextUrl));
      }
      return NextResponse.redirect(new URL('/perfil', req.nextUrl));
    }
    return NextResponse.next();
  }

  if (isRegistroRoute && isLoggedIn) {
    if (role === 'ADMIN') {
      return NextResponse.redirect(new URL('/cpanel/usuarios', req.nextUrl));
    }
    return NextResponse.redirect(new URL('/perfil', req.nextUrl));
  }

  if (isCpanelRoute) {
    if (!isLoggedIn) {
      return NextResponse.redirect(new URL('/login', req.nextUrl));
    }
    if (role !== 'ADMIN') {
      return NextResponse.redirect(new URL('/perfil', req.nextUrl));
    }
  }

  if (isPerfilRoute && !isLoggedIn) {
    return NextResponse.redirect(new URL('/login', req.nextUrl));
  }

  if (isActividadesRoute && !isLoggedIn) {
    return NextResponse.redirect(new URL('/login', req.nextUrl));
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    '/((?!api/auth|api/admin/base-datos/importar|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
