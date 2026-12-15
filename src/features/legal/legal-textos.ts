/**
 * Los textos legales de Elan (versión aprobada), como DATOS: secciones con título y bloques (párrafos, listas, enlaces).
 *
 * Marcadores que se reemplazan al dibujar (`rellenar` en `legal-relleno.ts`): `{RESPONSABLE}` y `{CORREO}` (de `legal-config.ts`);
 * `**así**` es negrita. Ninguno lleva datos reales: quién responde y el correo salen de variables de entorno.
 */

/** Fecha de la última actualización de la política y de los términos. */
export const FECHA_LEGAL = '14 de diciembre de 2026';

export const URL_DEFENSA_DEL_CONSUMIDOR = 'https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario';

export type Bloque =
  | { tipo: 'p'; texto: string }
  | { tipo: 'ul'; items: readonly string[] }
  /** Un enlace EXTERNO (se abre en otra pestaña): `texto` va antes, y el enlace muestra la dirección. */
  | { tipo: 'enlace'; texto: string; href: string };

export interface Seccion {
  titulo: string;
  bloques: readonly Bloque[];
}

export interface Documento {
  titulo: string;
  secciones: readonly Seccion[];
}

export const POLITICA_DE_PRIVACIDAD: Documento = {
  titulo: 'Política de privacidad',
  secciones: [
    {
      titulo: 'Quién es el responsable',
      bloques: [
        { tipo: 'p', texto: 'Elan es un servicio de {RESPONSABLE}. Para cualquier consulta sobre tus datos, escribe a **{CORREO}**.' },
      ],
    },
    {
      titulo: 'Qué datos guardamos',
      bloques: [
        {
          tipo: 'ul',
          items: [
            '**Tu cuenta:** tu correo y tu contraseña. La contraseña se guarda cifrada: nadie puede leerla, ni siquiera nosotros.',
            '**El nombre de tu empresa o el tuyo**, el que pones al crear la cuenta.',
            '**Lo que cargas en la app:** viajes (origen, destino, fechas, kilómetros, ingresos), gastos (monto, categoría, forma de pago, fecha, notas, litros), camiones (patente, marca, modelo, año), clientes (nombre, dirección, teléfono y correo), entregas y devoluciones.',
            '**Tu suscripción:** si estás en la prueba gratis, hasta cuándo pagaste y la fecha de cada mes que se suma. No vemos ni guardamos los datos de tu tarjeta ni de tu cuenta de Mercado Pago.',
            '**Si nos reportas un problema desde la app:** el texto que escribas y datos técnicos para encontrar el error (la versión de Elan, el navegador, el tamaño de la pantalla, el idioma y los últimos errores).',
            '**Datos técnicos de cada conexión:** como en cualquier sitio web, nuestros proveedores registran la dirección IP y la hora de cada ingreso, por seguridad.',
          ],
        },
      ],
    },
    {
      titulo: 'Para qué los usamos',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Solo para que Elan funcione: mostrarte tus datos, hacer las cuentas del Resumen, mandarte los correos de la cuenta (por ejemplo, para recuperar la contraseña), controlar tu suscripción y arreglar errores.',
        },
        {
          tipo: 'p',
          texto: '**No vendemos ni compartimos tus datos con nadie para publicidad. Elan no tiene publicidad ni herramientas de seguimiento.**',
        },
      ],
    },
    {
      titulo: 'Los datos de tus clientes',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Los datos de tus clientes los cargas tú. Tú eres responsable de tenerlos con permiso y de usarlos bien. Nosotros solo los guardamos para que tú los veas y no los usamos para nada más.',
        },
      ],
    },
    {
      titulo: 'Quién más los procesa (proveedores)',
      bloques: [
        { tipo: 'p', texto: 'Para funcionar, Elan usa estos servicios:' },
        {
          tipo: 'ul',
          items: [
            '**Supabase:** guarda la base de datos y las cuentas, en servidores de Amazon Web Services en San Pablo, Brasil.',
            '**Vercel:** sirve la página de Elan, desde servidores en varios países.',
            '**Google (Gmail):** envía los correos de la cuenta.',
            '**Mercado Pago:** cobra la suscripción. Lo que le das a Mercado Pago queda bajo su propia política de privacidad.',
          ],
        },
        {
          tipo: 'p',
          texto:
            'Como algunos de esos servidores están fuera de Argentina, **al usar Elan aceptas que tus datos se guarden y procesen en esos países**, que pueden no tener leyes de protección de datos iguales a las argentinas.',
        },
      ],
    },
    {
      titulo: 'Lo que queda guardado en tu celular o computadora',
      bloques: [
        { tipo: 'p', texto: 'Elan guarda en tu navegador, solo en tu equipo:' },
        {
          tipo: 'ul',
          items: [
            'tu sesión, para que no tengas que entrar cada vez;',
            'lo que estés escribiendo en un formulario, para no perderlo si se corta la señal;',
            'tu preferencia de tema claro u oscuro y si ya viste el recorrido de bienvenida.',
          ],
        },
        {
          tipo: 'p',
          texto: 'No usamos cookies de publicidad ni de seguimiento. Si usas un equipo compartido, cierra sesión al terminar.',
        },
      ],
    },
    {
      titulo: 'El buscador de Clientes',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Lo que escribes en el buscador de Clientes queda en la dirección de la página. Por eso puede quedar en el historial de tu navegador y en los registros técnicos de Vercel.',
        },
      ],
    },
    {
      titulo: 'Cuánto tiempo los guardamos',
      bloques: [
        {
          tipo: 'ul',
          items: [
            'Mientras tu cuenta exista.',
            'Puedes borrar tu cuenta cuando quieras desde Configuración → «Borrar mi cuenta»: tus datos se borran en el momento.',
            'Para que la prueba gratis se use una sola vez por correo, guardamos una huella de tu correo: un código que no permite saber cuál es. Esa huella queda guardada aunque borres la cuenta.',
            'Los registros de los pagos se conservan.',
            'Los reportes de problemas se conservan aunque borres la cuenta, sin quedar unidos a ella.',
          ],
        },
      ],
    },
    {
      titulo: 'Tus derechos',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Puedes pedir **ver, corregir, actualizar o borrar** tus datos, o una **copia** de todo lo que cargaste, escribiendo a {CORREO}. Te respondemos dentro de los 10 días corridos (para ver tus datos) o 5 días hábiles (para corregirlos o borrarlos), como dice la ley.',
        },
        {
          tipo: 'p',
          texto:
            'Para **borrar tu cuenta** no hace falta que nos escribas: también puedes hacerlo tú, desde Configuración → «Borrar mi cuenta». Se borra en el momento y no se puede deshacer. Antes de borrarla, cancela la suscripción: borrar la cuenta no frena el cobro de Mercado Pago.',
        },
        {
          tipo: 'p',
          texto:
            'El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley Nº 25.326.',
        },
        {
          tipo: 'p',
          texto:
            'La AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA, en su carácter de Órgano de Control de la Ley Nº 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.',
        },
      ],
    },
    {
      titulo: 'Cambios',
      bloques: [
        { tipo: 'p', texto: 'Si cambiamos esta política, te avisamos en la app antes de que el cambio empiece a valer.' },
      ],
    },
  ],
};

export const TERMINOS_DE_USO: Documento = {
  titulo: 'Términos de uso',
  secciones: [
    {
      titulo: 'Qué es Elan',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Elan es una app para que transportistas lleven el control de sus viajes, gastos, clientes y camiones. Es una herramienta de registro: **no reemplaza a un contador** ni emite facturas o documentos de transporte. Los números del Resumen salen de lo que cargas; revisa que tus datos estén bien.',
        },
      ],
    },
    {
      titulo: 'Tu cuenta',
      bloques: [
        {
          tipo: 'ul',
          items: [
            'La cuenta es personal: no compartas tu contraseña.',
            'Eres responsable de lo que se carga con tu cuenta.',
            'Si crees que alguien entró a tu cuenta, cambia la contraseña y avísanos a {CORREO}.',
          ],
        },
      ],
    },
    {
      titulo: 'Prueba gratis y suscripción',
      bloques: [
        {
          tipo: 'ul',
          items: [
            'Al crear tu cuenta tienes **30 días de prueba gratis**, sin dar tarjeta. La prueba gratis es **una sola vez por correo**.',
            'Si borras tu cuenta y vuelves a crear otra con el mismo correo, no tendrás otra prueba gratis.',
            'Después, Elan se paga **por mes**. El precio está en la pantalla «Suscripción».',
            'Se paga con **Mercado Pago**. Cada pago suma un mes.',
            'Si se vence tu mes, tienes **7 días más** para pagar. Pasados esos días, Elan queda **solo para mirar**: puedes ver y consultar tus datos, pero no cargar ni cambiar nada hasta que pagues.',
            '**No borramos tus datos por falta de pago.** Si quieres que los borremos, pídelo.',
            'Si cambia el precio, te avisamos en la app al menos 30 días antes. El precio nuevo se aplica desde el mes siguiente a ese aviso.',
          ],
        },
      ],
    },
    {
      titulo: 'Arrepentimiento (devolución)',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Puedes arrepentirte de la contratación **dentro de los 10 días corridos** desde que pagaste, sin dar motivos, con el **«Botón de arrepentimiento»**. Te devolvemos lo que pagaste por el mismo medio de pago.',
        },
      ],
    },
    {
      titulo: 'Baja',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Puedes dar de baja la suscripción **cuando quieras**, con el **«Botón de baja»**, sin dar motivos y sin costo. Te mandamos un código de tu pedido dentro de las 24 horas. Si pagas con débito automático de Mercado Pago, lo cancelamos; también puedes cancelarlo tú desde Mercado Pago. Si borras tu cuenta, cancela antes la suscripción: borrar la cuenta no frena el cobro de Mercado Pago.',
        },
      ],
    },
    {
      titulo: 'Uso correcto',
      bloques: [
        {
          tipo: 'p',
          texto:
            'No uses Elan para nada ilegal, ni intentes entrar a datos de otras cuentas o dañar el servicio. Si pasa, podemos suspender la cuenta.',
        },
      ],
    },
    {
      titulo: 'Funcionamiento del servicio',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Hacemos lo posible para que Elan funcione siempre y tus datos estén seguros, pero puede haber cortes por mantenimiento, por fallas de internet o de nuestros proveedores. Si hay un problema, avísanos a {CORREO}.',
        },
      ],
    },
    {
      titulo: 'Cambios en estos términos',
      bloques: [
        { tipo: 'p', texto: 'Si cambiamos estos términos, te avisamos en la app antes de que empiecen a valer.' },
      ],
    },
    {
      titulo: 'Ley aplicable y reclamos',
      bloques: [
        {
          tipo: 'p',
          texto:
            'Se aplican las leyes de la República Argentina, incluida la Ley 24.240 de Defensa del Consumidor. Puedes reclamar ante {CORREO} o ante el organismo de defensa del consumidor que te corresponda.',
        },
        {
          tipo: 'enlace',
          texto: 'Defensa de las y los consumidores. Para reclamos ingrese aquí →',
          href: URL_DEFENSA_DEL_CONSUMIDOR,
        },
      ],
    },
  ],
};

/** Los dos botones de la ley: lo que cada uno dice y manda (el asunto del correo y el título de la pantalla). */
export type TipoDePedido = 'arrepentimiento' | 'baja';

export interface TextosDelPedido {
  titulo: string;
  asunto: string;
  /** Qué hace, en pocas líneas. */
  explicacion: readonly string[];
}

export const PEDIDOS: Record<TipoDePedido, TextosDelPedido> = {
  arrepentimiento: {
    titulo: 'Botón de arrepentimiento',
    asunto: 'Botón de arrepentimiento',
    explicacion: [
      'Si te arrepentiste de contratar Elan, puedes pedir la devolución dentro de los 10 días corridos de haber pagado. No tienes que dar motivos.',
      'Te devolvemos lo que pagaste por el mismo medio de pago.',
    ],
  },
  baja: {
    titulo: 'Botón de baja',
    asunto: 'Botón de baja',
    explicacion: [
      'Puedes dar de baja tu suscripción cuando quieras, sin costo y sin dar motivos.',
      'Si pagas con débito automático de Mercado Pago, también puedes cancelarlo tú desde Mercado Pago.',
    ],
  },
};

export const TEXTO_COMO_ENVIAR =
  'Toca el botón: se abre tu aplicación de correo con el pedido casi listo. Completa tus datos y envíalo.';
export const TEXTO_RESPUESTA = 'Te respondemos dentro de las 24 horas con el código de tu pedido.';
export const BOTON_ENVIAR_PEDIDO = 'Enviar pedido por correo';
export const BOTON_COPIAR_CORREO = 'Copiar correo';
export const AVISO_CORREO_COPIADO = 'Correo copiado.';
export const AVISO_NO_SE_COPIO = 'No se pudo copiar. Escríbelo a mano.';
export const ENLACE_TERMINOS = 'Lee los Términos de uso';
