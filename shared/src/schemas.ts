import { z } from 'zod';

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const SignupSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(6).max(200),
  name: z.string().trim().min(1).max(40),
  role: z.unknown().optional(), // accepted but ignored — signup is always fan
});
export const LoginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});
export const PredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(BUCKETS),
});
export const ChatSchema = z.object({
  text: z.string().trim().min(1).max(280),
});
export const AskSchema = z.object({
  question: z.string().trim().min(1).max(300),
});
export const SimulateSchema = z.object({
  count: z.number().int().min(1).max(36).optional(),
});
