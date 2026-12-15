/**
 * M-45.2 - Consolidacion de adaptadores.
 * La implementacion canonica de FigmaAdapter es `../figma.ts` (M-11, la que
 * consumen skills/tests). Este modulo M-13 quedo como re-export para no
 * romper rutas historicas; no hay una segunda implementacion.
 */
export * from '../figma.js';
