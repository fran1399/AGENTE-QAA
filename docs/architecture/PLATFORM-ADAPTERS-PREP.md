# Preparación de Adaptadores de Plataforma (M-11)

| Campo | Valor |
| --- | --- |
| Fecha | 2026-12-01 |
| Estado | **IMPLEMENTADO (Definición de Contrato)** |
| Archivos | `automation/runner/adapters/figma.ts`, `automation/runner/adapters/database.ts`, `automation/runner/adapters/cloudwatch.ts`, `automation/runner/adapters/gitlab.ts` |

## 1. Propósito

Definir contratos base para futuras integraciones con plataformas externas (Figma, bases de datos, CloudWatch, GitLab) sin implementar conexión real aún.

## 2. Adaptadores de Preparación

Cada adaptador extiende `AdapterBase` y define:

- `adapter_id`: Identificador único
- `name`: Nombre legible
- `platform`: Plataforma objetivo
- `connection_type`: Tipo de conexión (mcp, http, sdk, cli, file)
- `authentication`: Método de autenticación (credenciales desde variables de entorno, nunca en el repo)
- `operations`: Operaciones soportadas (con indicación de aprobación humana requerida)
- `read_only_mode`: Si true, solo operaciones de lectura

## 3. Adaptadores Definidos

| Adaptador | Plataforma | Conexión | Modo | Estado |
|-----------|------------|----------|------|--------|
| FigmaAdapter | Figma | http | Read-only | Preparación |
| DatabaseAdapter | Base de datos | sdk | Read-only | Preparación |
| CloudWatchAdapter | CloudWatch | sdk | Read-only | Preparación |
| GitLabAdapter | GitLab | http | Read-only | Preparación |

## 4. Patrón de Implementación

Cada adaptador sigue el mismo patrón:

```typescript
export class FigmaAdapter extends AdapterBase {
  static readonly ADAPTER_ID = 'ADAPTER-FIGMA-001';

  constructor() {
    super({
      adapter_id: FigmaAdapter.ADAPTER_ID,
      name: 'Figma Adapter',
      platform: 'figma',
      version: '0.1.0',
      connection_type: 'http',
      endpoint: undefined,
      authentication: {
        type: 'api_key',
        credential_source: 'env:FIGMA_API_TOKEN',
        required_scopes: ['file_read']
      },
      read_only_mode: true
    });
  }

  protected getOperation() { ... }
  protected async doExecute() { ... }
}
```

## 5. Contrato Platform Adapter

El schema `qa/schema/platform-adapter.schema.json` define la estructura de datos para adaptadores de plataforma, incluyendo:

- `adapter_id`, `name`, `platform`, `version`
- `connection_type`, `endpoint`
- `authentication` (tipo, fuente de credenciales, scopes requeridos)
- `operations` (con indicación de aprobación humana)
- `data_mapping` (mapeo entre entidades de AGENTE-QAA y la plataforma)
- `read_only_mode`

## 6. Futura Implementación

Para activar un adaptador de preparación:

1. Implementar `getOperation()` con las operaciones soportadas.
2. Implementar `doExecute()` con la lógica de conexión real.
3. Agregar la skill correspondiente que use el adaptador.
4. Agregar configuración de credenciales (variables de entorno, nunca en el repo).
5. Crear pruebas unitarias e integración.

## 7. Limitaciones

- Ningún adaptador de preparación tiene conexión real implementada.
- Todas las operaciones devuelven error indicando que están en preparación.
- No hay credenciales configuradas para ninguna plataforma externa.
