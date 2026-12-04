import { z } from 'zod';
import { LOCALE } from '#shared/domain';

export const localeSchema = z.enum(LOCALE);
