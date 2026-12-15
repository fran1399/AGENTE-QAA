# M-37 - Matriz de controles

Estado: mapeo **documental y de evidencia disponible**. No hay certificacion ni auditoria externa.

| Marco | Controles iniciales | Uso |
|---|---|---|
| ISO 29119 | planificacion por riesgo, trazabilidad, evidencia | Alineacion de proceso QA |
| ISO 27001 | logging, acceso, cambios | Controles de seguridad |
| SOC 2 | monitoreo, disponibilidad | Operacion y respuesta |
| PCI DSS | logs protegidos, minimo privilegio | Si aplica al entorno |
| IEC 62304 | verificacion, riesgo | Si el producto es software medico |
| OWASP | autorizacion, inyeccion, secretos, dependencias | Seguridad de aplicacion |

## Columnas por control

`control_id`, marco, titulo, requisito, evidencia requerida, evidencia disponible, brecha, responsable, estado y recomendacion.

## Estados

- `NOT_ASSESSED`: sin evaluacion.
- `GAP`: falta evidencia.
- `EVIDENCE_AVAILABLE`: la evidencia existe, requiere revision humana.
- `ALIGNED_DOCUMENTED`: alineacion documentada, no auditada.
- `AUDITED`: revision humana registrada en M-37 con responsable y nota.

## Regla

Un marco aplicable debe justificarse con negocio, jurisdiccion y alcance. AGENTE-QAA no afirma cumplimiento legal automatico. La matriz es una herramienta de preparacion y brechas.
