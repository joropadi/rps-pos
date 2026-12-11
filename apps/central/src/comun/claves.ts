import { z } from 'zod';

/** Contraseña que el usuario elige: al menos 8 caracteres con letras y números. */
export const ClaveNueva = z
  .string()
  .min(8, 'La contraseña nueva debe tener al menos 8 caracteres')
  .max(100)
  .refine((x) => /[A-Za-z]/.test(x) && /\d/.test(x), 'Use letras y números en la contraseña nueva');
