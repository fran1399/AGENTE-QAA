# Evaluación de accesibilidad (M-09)

| Campo | Valor |
| --- | --- |
| Fecha | 2026-10-22 |
| Estado | **IMPLEMENTADO (2026-10-22)** |
| Motor | Node.js puro + Playwright DOM inspection — `automation/runner/accessibility.ts` |
| Reglas | WCAG 2.1 heurísticas (1.1.1, 1.3.1, 2.4.2, 2.4.4, 3.3.2, 4.1.2) |
| Evidencia | `a11y-<test_case_id>.json` adjuntado por Test Case + navegador |
| Reporte | Pestaña en `report.html` + campos en `report.json` + propiedades en `junit.xml` |

## 1. Propósito

Evaluar condiciones de accesibilidad en páginas renderizadas durante pruebas
Playwright, generando hallazgos trazables por Test Case y navegador.

Los hallazgos de accesibilidad **no** se convierten automáticamente en *bugs
confirmados*. Requieren análisis de QA y Failure Classification.

## 2. Motor de evaluación

Implementado en **Node.js puro** usando `page.evaluate()` de Playwright para
inspeccionar atributos del DOM directamente. No usa axe-core ni la API de
accesibilidad de Playwright (que puede no estar disponible en todas las
versiones).

### Reglas verificadas automáticamente

| Regla | WCAG | Severidad | Descripción |
| --- | --- | --- | --- |
| `image-alt` | 1.1.1 | Serious | Imágenes deben tener texto alternativo (alt o aria-label). |
| `button-name` | 4.1.2 | Serious | Botones deben tener nombre accesible. |
| `link-name` | 2.4.4, 4.1.2 | Serious | Enlaces deben tener nombre accesible. |
| `form-field-label` | 3.3.2 | Serious | Campos de formulario deben tener etiqueta asociada. |
| `heading-order` | 1.3.1 | Moderate | Los niveles de encabezado no deben saltarse. |
| `main-landmark` | 1.3.1 | Moderate | La página debe tener un punto de referencia principal (`<main>`). |
| `page-title` | 2.4.2 | Serious | La página debe tener un título descriptivo. |

### Reglas que requieren revisión manual (no verificables automáticamente)

- `color-contrast` — contraste de color
- `keyboard-focus-indicator` — indicador de foco de teclado
- `skip-links` — enlaces de salto
- `aria-attribute-validity` — validez de atributos ARIA
- `focus-order` — orden de foco
- `complex-images` — imágenes complejas
- `captions-audio` — subtítulos y audio

## 3. Integración con el runner

### Habilitar la escaneación

```
node automation/.dist/runner/runner.js --suite <id> --a11y
```

El spec de prueba debe llamar a `attachAccessibility(testInfo, page, test_case_id, browser)`
al final de cada prueba (o cuando el DOM esté estable). El runner lee el
JSON adjunto y lo incluye en el reporte.

### Ejemplo de uso en un spec

```typescript
import { test, expect } from '@playwright/test';
import { targetUrl, attachAccessibility } from '../../runner/support';

test('TC-DEMO-WEB-1 home renders catalog', async ({ page }) => {
  await page.goto(targetUrl());
  // ... assertions ...
  await attachAccessibility(testInfo, page, 'TC-DEMO-WEB-1', 'chromium');
});
```

El navegador se detecta desde `testInfo.project.name` (Chromium/Firefox/WebKit).

## 4. Integración con reportes

### HTML (report.html)

Pestaña **Accesibilidad (M-09)** que muestra, por Test Case con escaneo:

- Estado (PASS / Con hallazgos).
- Total de hallazgos y distribución por severidad (crítico, serio, moderado,
  menor).
- Detalle de cada hallazgo: regla, nombre, referencia WCAG, objetivo,descripción,
  remediación, evidencia.
- Reglas que requieren revisión manual.
- Nota: los hallazgos no confirman defectos por sí solos.

### JSON (report.json)

Campo `a11y_scans[]` con el resultado de cada escaneo, incluyendo hallazgos,
métricas y estado.

### JUnit XML (`--junit`)

Propiedades de suite `a11y_scans.total`, `.pass`, `.fail`, `.findings`. Los
hallazgos de accesibilidad no se convierten en fallos de prueba en JUnit.

## 5. Semántica de resultados

- `PASS`: Sin problemas de accesibilidad detectados automáticamente.
- `FAIL`: Se detectaron hallazgos automáticos (requieren revisión de QA).
- `scanCompleted: false`: El escaneo no se pudo completar (error).

Un `FAIL` de accesibilidad **no** anula un fallo funcional, ni un fallo
funcional anula un `FAIL` de accesibilidad. Son dimensiones independientes.

## 6. Limitaciones

- Solo reglas verificables automáticamente mediante inspección del DOM. Muchas
  barreras de accesibilidad requieren pruebas con usuarios reales y tecnologías
  asistivas.
- No se evalúa contraste de color, orden de foco de teclado, enlaces de salto ni
  validez de atributos ARIA complejos automáticamente (marcados como revisión
  manual).
- No se valida en aplicaciones comerciales externas; solo suites demo locales.
- No se usa axe-core ni otras herramientas externas de accesibilidad.

## 7. Pruebas automatizadas

- `automation/tests/accessibility.spec.ts` — 5 tests unitarios de helpers
  (contar nodos, buscar por rol, extraer nivel de encabezado).
- `automation/tests/accessibility.integration.spec.ts` — 7 tests de integración
  con navegador real (título faltante, imagen sin alt, botón sin nombre, botón
  vacío, punto de referencia principal faltante, página aprobada, metadatos
  correctos).
