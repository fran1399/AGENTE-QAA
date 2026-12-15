# M-37 - Integridad de evidencia

## Regla central

`NO EVIDENCE = NO CONFIRMED RESULT`. Un hash verifica que el contenido no cambio; **no** prueba quien lo produjo ni equivale a firma digital.

## Registro

Cada evidencia: `evidence_id`, origen (M-21/M-30/M-36/M-34/M-31), proyecto, ejecucion, fecha, actor, tipo, SHA-256, bytes, ubicacion, integridad y enlaces de trazabilidad.

## Deteccion

| Estado | Significado |
|---|---|
| VERIFIED | Archivo existe, dentro de roots, hash real calculado |
| MISSING | Ruta inexistente |
| MODIFIED | Hash declarado != hash real |
| DUPLICATE | Misma ruta o mismo hash que otra evidencia |
| INCONSISTENT | Fuera de roots, no es archivo o ilegible |
| UNKNOWN | Referencia no verificable como archivo (p. ej. evidencia M-36 textual) |

Roots autorizados: repositorio, data root del proyecto y pipeline root.

## Recuperacion

Estado de auditoria corrupto: se conserva copia `.corrupt-<timestamp>` y se continua con estado vacio. No se inventan paquetes ni evidencias.

## Que no hace

- No firma.
- No autentica origen.
- No convierte integridad en PASS de un Test Case.
- No borra evidencia.
