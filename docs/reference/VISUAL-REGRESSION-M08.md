# Regresión visual automática (M-08)

| Campo | Valor |
| --- | --- |
| Fecha | 2026-10-22 |
| Estado | **IMPLEMENTADO (2026-10-22)** |
| Motor | Node.js puro (sin dependencias externas) — `automation/runner/image-comparison.ts` |
| Baseline | `automation/.baselines/<suite_id>/<test_case_id>/<browser>/<viewport>x<viewport>@<dpr>/` |
| Evidencia | Capturas PNG aisladas por navegador + imágenes de diferencia generadas |
| Reporte | Pestaña en `report.html` + campos en `report.json` + propiedades en `junit.xml` |

## 1. Propósito

Detectar automáticamente diferencias visuales entre una captura obtenida durante
una prueba y una imagen de referencia aprobada (*baseline*), generando evidencias
visuales de las diferencias sin alterar la semántica de los resultados QA.

Una diferencia visual **no** se convierte automáticamente en un *bug confirmado*.
Requiere Failure Classification (Bug Analyst) y análisis de QA.

## 2. Motor de comparación

Implementado en **Node.js puro** (`node:fs`, `node:path`, `node:zlib`) sin
dependencias externas:

- **Parsing de PNG**: lee cabeceras PNG (IHDR, IDAT, IEND), desinfla con zlib y
  des-filtra scanlines (None/Sub/Up/Average/Paeth).
- **Comparación píxel a píxel**: compara canales RGBA con tolerancia configurable.
- **Imagen de diferencia**: genera un PNG donde los píxeles diferentes se
  resaltan en rojo sobre el resto de la captura actual.
- **Métrica cuantitativa**: porcentaje de píxeles diferentes, píxeles totales,
  diferencia máxima de canal, diferencia media de canal, límites de la región
  diferente.
- **Dimensiones incompatibles**: detectadas y reportadas como `DIMENSION_MISMATCH`
  sin producir comparaciones engañosas.
- **Capturas/referencias ausentes**: `NO_BASELINE` o `INVALID_IMAGE`, nunca `PASS`.
- **Originales intactos**: las capturas y baselines nunca se modifican.

### Tolerancia

El umbral es un porcentaje (0-100) de píxeles diferentes permitido. Se mapea a
una tolerancia de canal (0-255). Si `diff_percentage <= threshold` → `MATCH`;
si `diff_percentage > threshold` → `DIFF`.

## 3. Gestión de baselines

Las baselines viven en `automation/.baselines/` (fuera de `qa/` para no
contaminar el descubrimiento de artefactos M-01 `--bundle qa`):

```
automation/.baselines/
  <suite_id>/
    <test_case_id>/
      <browser>/
        <viewport>x<viewport>@<dpr>/
          baseline.png   # referencia aprobada (nunca auto-sobrescrita)
          meta.json      # metadatos de aprobación
```

### meta.json

```json
{
  "test_case_id": "TC-DEMO-WEB-1",
  "browser": "chromium",
  "viewport": { "width": 1280, "height": 720 },
  "device_scale_factor": 1,
  "approved": true,
  "approved_at": "2026-10-22T10:00:00Z",
  "approved_by": "sistema",
  "created_at": "2026-10-22T10:00:00Z",
  "source_capture_path": "automation/.runs/.../evidence/TC-..._test-finished-1.png",
  "image_size": { "width": 1280, "height": 720 },
  "image_format": "png"
}
```

### Comandos

- **Crear baseline** (explícito, nunca automático):
  ```
  node automation/.dist/runner/runner.js --suite <id> --browsers chromium --visual-baseline --create-baseline
  ```
  Crea una baseline si no existe. Falla si ya existe (usar `update-baseline`).

- **Actualizar baseline** (explícito, requiere aprobación):
  Reemplaza la baseline existente preservando metadatos de aprobación previa.

- **Aprobar baseline**: marca `approved: true` con fecha y responsable.

- **Eliminar baseline**: operación explícita y destructiva.

### Reglas de oro

- Una corrida CI **nunca** actualiza baselines automáticamente (evita ocultar
  regresiones).
- Una baseline ausente se reporta como `NO_BASELINE` (referencia pendiente), no
  como `PASS`.
- Cada baseline está asociada a Test Case + navegador + viewport + escala. Nunca
  se comparan capturas de distintos navegadores contra una referencia incompatible.

## 4. Estabilidad de las capturas

Reutiliza las condiciones de captura equivalentes establecidas en M-07:

- Viewport `1280×720` en los tres motores.
- `deviceScaleFactor: 1` forzado en la matriz (WebKit usa DPR 2 por defecto;
  la matriz lo sobrescribe para que los PNG coincidan en 1280×720).
- `screenshot: on` en matriz (captura cada Test Case).
- `trace: retain-on-failure`, `video: retain-on-failure`, `headless: true`.
- `QAA_WORKERS=1` en matriz para evitar carreras de cierre de contextos (Firefox).

Máscaras de exclusión: definidas explícitamente con justificación válida. Nunca
se ocultan regiones completas ni se aumenta la tolerancia automáticamente para
conseguir un resultado exitoso.

## 5. Integración con reportes

### HTML (report.html)

Pestaña **Comparativa** (M-07) ampliada con una sección **Comparación visual
(M-08)** que muestra, por Test Case con baseline:

- Captura de referencia (baseline).
- Captura actual de la corrida.
- Imagen de diferencias (áreas resaltadas en rojo).
- Porcentaje de diferencia y umbral configurado.
- Resultado de la comparación (MATCH / DIFF / NO_BASELINE / DIMENSION_MISMATCH /
  INVALID_IMAGE).
- Regiones diferentes con coordenadas de límites.
- Información del Test Case, navegador y condiciones de captura.
- Enlaces a las imágenes originales.

### JSON (report.json)

Campo `visual_comparisons[]` con el resultado de cada comparación, incluyendo
métricas, estado, umbral y rutas a los artefactos.

### JUnit XML (`--junit`)

Propiedades de suite `visual_comparisons.total`, `.match`, `.diff`,
`.no_baseline`, `.error`. No se convierten diferencias visuales en fallos de
producto: son metadatos informativos.

## 6. Semántica de resultados

| Estado | Significado |
| --- | --- |
| `MATCH` | La captura coincide con la baseline dentro del umbral. |
| `DIFF` | Diferencia visual por encima del umbral. |
| `NO_BASELINE` | No existe baseline aprobada para estas condiciones. |
| `DIMENSION_MISMATCH` | Dimensiones incompatibles entre captura y baseline. |
| `INVALID_IMAGE` | No se pudo leer una de las imágenes. |

- `FAIL` visual **no** anula un fallo funcional, ni un fallo funcional anula un
  `FAIL` visual.
- Una diferencia visual **no confirma un defecto** del producto.
- `NO EVIDENCE = NO CONFIRMED RESULT`.

## 7. Pruebas automatizadas

- `automation/tests/visual-comparison.spec.ts` — 8 tests unitarios del motor
  (imágenes idénticas, diferencias arriba/abajo del umbral, dimensión mismatch,
  baseline inexistente, captura ausente, imagen inválida, metadatos de baseline,
  generación de imagen de diferencia).
- `automation/tests/baseline-manager.spec.ts` — 9 tests unitarios de gestión de
  baselines (crear, actualizar, aprobar, eliminar, listar, distinguir
  viewport/DPR, no sobrescribir accidentalmente).

## 8. Limitaciones

- No hay detección de regiones específicas más allá de los límites de la zona
  diferente (rectángulo delimitador).
- No hay comparación contra múltiples baselines por Test Case (una por
  combinación TC+navegador+viewport+DPR).
- No hay integración con herramientas externas de comparación visual (axe-core,
  etc. no se usan; todo es código propio).
- No se valida en aplicaciones comerciales externas; solo suites demo locales.
