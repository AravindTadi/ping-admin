import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 10;

export const ChangePasswordInput = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(200),
    newPassword: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
      .max(200, "Use at most 200 characters."),
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ["newPassword"],
    message: "Choose a password that's different from your current one.",
  });
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;
