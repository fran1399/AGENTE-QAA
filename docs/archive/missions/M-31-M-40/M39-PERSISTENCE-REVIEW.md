# M-39 - Persistencia

## Estado

Se mantienen los stores JSON por dominio de M-38.5. No se migraron datos. M-39 agrega `LocalKeyProvider` con `automation/.../integration-keys/keys.json`, versionado y sin exponer material por API.

## Evaluacion

- Atomicidad: write temporal + rename en los stores principales.
- Concurrencia: M-34 usa lock; Evaluation y Enterprise usan escritura atomica pero no lock cross-process. Riesgo aceptado para operacion local single-writer.
- Recuperacion: los stores relevantes conservan `.corrupt-<timestamp>`.
- Aislamiento: project_id en stores y rutas por proyecto.
- Retencion: politicas declaradas; no hay borrado automatico.

## Decision

No crear una abstraccion unica obligatoria ni migrar todos los stores. Si se necesita enterprise, migrar a base de datos/objeto cifrado con plan de integridad y rollback. Documentacion historica de raiz: indexar, no borrar.

## Pendiente

Lock cross-process para Evaluation/Enterprise si se ejecutan multiples writers; backup/restore probado en migracion Enterprise.
