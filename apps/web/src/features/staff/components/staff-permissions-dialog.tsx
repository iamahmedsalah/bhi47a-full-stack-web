"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  formatStaffDisplayName,
  PERMISSIONS,
  type Permission,
} from "@student-portal/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StaffPermissionFields } from "./staff-permission-fields";
import type { StaffMember } from "../types";

interface Props {
  staff: StaffMember;
  pending: boolean;
  onClose: () => void;
  onSave: (permissions: Permission[]) => Promise<void>;
}

export function StaffPermissionsDialog({
  staff,
  pending,
  onClose,
  onSave,
}: Props) {
  const t = useTranslations("staff");
  const locale = useLocale();
  const [selected, setSelected] = useState<Permission[]>(
    () => staff.permissions.filter((permission) => permission !== PERMISSIONS.CONTROL_COURSEWORK_RULES),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        dir={locale === "ar" ? "rtl" : "ltr"}
        flush
        className="max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>
            {t("permissions.title", {
              name: formatStaffDisplayName(staff, locale),
            })}
          </DialogTitle>
          <DialogDescription>{t("permissions.description")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <StaffPermissionFields
            value={selected}
            onChange={setSelected}
            disabled={pending}
          />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            disabled={pending}
            onClick={() => onSave(selected)}
            className="gap-2 rtl:order-first"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
