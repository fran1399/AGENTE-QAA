# Matriz multi-navegador (M-07)

| Campo | Valor |
| --- | --- |
| Estado | **IMPLEMENTADO (2026-10-22)** |
| Motores | Chromium (Blink), Firefox (Gecko), WebKit (WebKit) |
| Plataformas | `web` y `pwa`; `api` no admite matriz |
| CLI | `--browsers chromium,firefox,webkit` (opcional) |
| Reporte consolidado | `report.json` + `report.html` con pestaña **Comparativa** |
| Alcance visual | Comparación lado a lado; **sin** pixel diff, baselines ni regiones (M-08) |

## 1. Propósito

Ejecutar **la misma suite Web** en dos o más motores, con evidencia aislada por
navegador y un reporte consolidado que permita comparar el resultado **funcional**
de cada Test Case sin inventar equivalencias.

M-07 **no** decide qué navegador es correcto, no clasifica FAIL y no convierte una
diferencia de estado en un Bug. Esa responsabilidad sigue siendo de `bug-analyst`
(Failure Classification) y `qa-reviewer` (revisión independiente).

## 2. Uso

```bash
# Matriz de dos motores
npm run suite -- --suite SUITE-demo-qaa-web --browsers chromium,firefox --out ../runs/demo-matrix --junit

# Matriz completa (scripts de demo)
npm run demo:matrix

# Un solo motor también activa el modo matriz (la Comparativa explica que faltan ejecuciones)
npm run suite -- --suite SUITE-demo-qaa-web --browsers chromium
```

Reglas de validación:

- Solo se aceptan `chromium`, `firefox` y `webkit`; un valor inválido, vacío o
  duplicado termina con **exit 2**.
- `--browsers` solo aplica a manifiestos `platform: web` o `pwa`; en `api`
  termina con **exit 2**.
- Todos los navegadores solicitados deben estar declarados en
  `requirements.need.browsers` del manifiesto; si falta uno, **exit 2**.
- Sin `--browsers` se mantiene el comportamiento previo: Chromium, mismas rutas
  de salida, mismos reportes y captura `only-on-failure`.

## 3. Ejecución y aislamiento

Cada navegador se ejecuta en un **proceso Playwright independiente** con su
propio directorio de salida. Esto evita colisiones de `results.raw.json`,
`report.*`, trazas, capturas y stores de auto-healing, y permite mapear cada
resultado a su motor sin ambigüedad.

```
<out>/
├─ report.json / report.html / junit.xml     # consolidado
├─ execution_trace.json                     # traces de todos los navegadores
├─ summary.json
├─ data_verification.json                   # M-06: una sola vez por sesión
└─ browsers/
   ├─ chromium/
   │  ├─ report.json / report.html
   │  ├─ execution_trace.json / summary.json / results.raw.json
   │  └─ evidence/TC-..._*.png|*.json
   ├─ firefox/…
   └─ webkit/…
```

- El runner inyecta `QAA_BROWSER` y `QAA_SCREENSHOT=on`; el proyecto Playwright y
  la política de captura se seleccionan desde el entorno, nunca desde los specs.
- En modo matriz cada ejecución de navegador usa **un worker** para evitar carreras
  de cierre de contextos (observadas en Firefox bajo carga). El modo legacy no
  cambia su cantidad de workers.
- Las capturas de un mismo Test Case se nombran con el `test_case_id` como prefijo
  (`TC-..._test-finished-1.png`), de modo que dos casos del mismo navegador no se
  sobrescriban.
- El store de auto-healing sigue las mismas reglas: sin store explícito vive en
  `<browser>/autoheal_store.json`; con `--autoheal-store <base>.json` se usa
  `<base>.chromium.json`, `<base>.firefox.json` y `<base>.webkit.json`.

### Pre-flight y errores

El pre-flight (M-04) recibe **todos** los navegadores seleccionados:

- Si alguno no está instalado/disponible, **toda la matriz** queda `BLOCKED` con
  exit 3 y causas explícitas; no se ejecuta ningún navegador ni se genera un
  PASS parcial. El reporte consolidado registra cada navegador como `BLOCKED`.
- Si un navegador falla durante la ejecución (error global, crash, spec que no
  carga), se registra como error de infraestructura **de ese navegador**, se
  continúa con los restantes y el consolidado queda `FAIL`. Nunca hay PASS global.

### Configuración efectiva de captura

- `viewport`: `1280×720` en Chromium, Firefox y WebKit.
- `deviceScaleFactor`: `1` en los tres motores. Playwright usa `Desktop Safari`
  para WebKit, cuyo perfil predeterminado es `2`; la matriz lo sobrescribe para
  que los PNG reales también sean `1280×720`.
- `screenshot`: `on` en matriz (legacy conserva `only-on-failure`).
- `trace` y `video`: `retain-on-failure`; `headless: true`; sin `isMobile` ni
  `hasTouch`.
- La verificación se hace sobre los encabezados de los PNG generados, no solo
  sobre los valores declarados en el reporte.

## 4. Modelo de reporte (aditivo)

`qa/schema/execution-report.schema.json` incorpora:

| Campo | Dónde | Uso |
| --- | --- | --- |
| `browser` | raíz del reporte por navegador y en `cases[]` | motor de la ejecución |
| `browser_runs[]` | reporte consolidado | una entrada por navegador con `status`, `summary`, `duration_ms`, `capture`, `cases` y rutas a sus artefactos |
| `capture.viewport` / `capture.device_scale_factor` | `browser_runs[]` | condiciones reales de captura |
| `browser` | `evidence_index[]` y `browser_runs[].cases[]` | trazabilidad de la evidencia |

Los reportes legacy no incorporan estos campos; el esquema los acepta como
aditivos. Los reportes por navegador son reportes completos y válidos por sí
mismos, con la pestaña Comparativa mostrando la explicación de que hace falta una
segunda ejecución.

## 5. Pestaña Comparativa

- **Filas**: Test Cases. **Columnas**: navegadores (dos, tres o más).
- **Celdas**: estado, duración, enlace al detalle (`report.html#case-...`) y enlace
  a la evidencia original de ese navegador.
- **Discrepancia**: estados distintos entre ejecuciones comparables. Se resalta y
  se indica explícitamente que **no demuestra por sí sola un defecto del producto**.
- **No ejecutado**: el Test Case existe en la suite pero esa ejecución no produjo
  resultado. **No comparable**: el mismo ID aparece con título o spec distintos;
  no se fuerza una comparación ni se marca discrepancia.
- **Cobertura incompleta**: al menos una ejecución no tiene el caso; se informa
  como cobertura, no como equivalencia.
- Si hay menos de dos ejecuciones comparables, se muestra una explicación en lugar
  de una tabla vacía.
- La navegación por pestañas usa roles WAI-ARIA (`tablist`, `tab`, `tabpanel`),
  `aria-selected`, `aria-controls`, roving `tabindex` y teclas flecha/Home/End.

### Capturas

- Se muestran lado a lado por Test Case, con etiqueta de navegador, enlace a la
  imagen original, ejecución/evidencia de origen, dimensiones reales leídas del
  encabezado del archivo y condiciones de captura.
- La ausencia de imagen se muestra como **Sin captura**; nunca se inventa una.
- Si las dimensiones reales difieren, se indica. La matriz fuerza
  `deviceScaleFactor: 1` en los tres motores —Playwright usa `Desktop Safari`
  para WebKit, cuyo perfil predeterminado es 2— para que las capturas reales
  sean equivalentes. Si en el futuro una configuración produce una imagen
  mayor, una diferencia explicada por el `deviceScaleFactor` se distingue de
  una diferencia real de layout; en el primer caso se informa como escala, no
  como pérdida de comparabilidad.
- No se generan imágenes diff, no se detectan regiones y no se afirma una
  diferencia visual automática. Ese motor es M-08 y queda fuera de alcance.

### M-06 y M-05 en matriz

- Las verificaciones de datos M-06 son lecturas SQLite independientes del
  navegador: se ejecutan **una vez por sesión**, se adjuntan al trace consolidado
  y no se duplican en los reportes por navegador.
- M-05 conserva sus guardrails por navegador; los stores nunca se comparten entre
  motores. Los contadores de auto-healing del consolidado son la suma de las
  ejecuciones, y el estado real de cada Test Case no se altera.

## 6. JUnit XML

`junit.xml` se deriva del mismo modelo consolidado:

- `classname="<suite>.<browser>"` y `<property name="browsers" ...>` identifican el
  motor y el conjunto ejecutado.
- Los contadores conservan el consolidado: los FAIL de casos son `<failure>`; los
  errores de infraestructura y de M-06 son `<error>` en casos sintéticos
  `*.suite-level`.
- Un FAIL de verificación de datos que no corresponde a un Test Case se representa
  como `<failure type="DATA_VERIFICATION">` sintético, para que `failures` coincida
  con `summary.failed` sin inventar un defecto de producto.
- Sin `--browsers`, la salida JUnit legacy no incorpora el navegador.

## 7. Validación real

Comandos ejecutados localmente (Node 24.21.0, Python 3.12.10, Playwright 1.64.0):

```bash
npm run typecheck
npm test
npm run demo
npm run demo:matrix
python qa/tools/validate_contracts.py --bundle automation/.runs/suite-demo-web-matrix
```

Resultados verificados:

- Matriz Chromium + Firefox: 4 PASS, evidencia y stores aislados, JSON/HTML/JUnit
  coherentes, bundle M-01 válido.
- Matriz Chromium + Firefox + WebKit: 6 PASS; capturas reales 1280×720 en los
  tres motores (`deviceScaleFactor: 1`), con condiciones de captura
  equivalentes y sin advertencia de escala.
- Bloqueo por navegador faltante: exit 3, consolidado `BLOCKED`, sin ejecución
  parcial.
- Error de infraestructura en un navegador: se registra y el resto continúa; el
  consolidado queda `FAIL`.
- M-06 una sola vez por sesión; M-05 en matriz con stores
  `<base>.chromium.json` / `<base>.firefox.json`.
- Suite de pruebas: **88 tests** de Playwright, incluidos los E2E reales de la
  matriz.

## 8. Limitaciones

- No hay pixel diff, imágenes diff, detección de regiones, baselines ni tolerancias
  visuales (M-08).
- La comparación visual es lado a lado y se apoya en dimensiones y condiciones de
  captura; no prueba equivalencia pixel a pixel.
- Una discrepancia de estado requiere Failure Classification y análisis de QA; el
  reporte no la presenta como Bug confirmado.
- Los navegadores deben estar instalados (`npm run browsers:install:all`); la
  matriz no descarga motores durante la corrida.
- La verificación de CI remota queda pendiente de publicación; los comandos y
  resultados anteriores son locales.
