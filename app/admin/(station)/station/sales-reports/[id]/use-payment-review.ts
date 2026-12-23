"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { apiPatch } from "@/lib/client/api";
import { uploadClientFile } from "@/lib/client-upload";
import type { PaymentLine } from "./sales-report-model";

export type ReviewDecision = "APPROVED" | "REJECTED";

/** State and actions for reviewing one payment line and managing its receipt. */
export function usePaymentReview(stationId: string, reportId: string) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [line, setLine] = React.useState<PaymentLine | null>(null);
  const [decision, setDecision] = React.useState<ReviewDecision>("APPROVED");
  const [reason, setReason] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [apiError, setApiError] = React.useState<string | null>(null);
  const [uploadingPaymentId, setUploadingPaymentId] = React.useState<string | null>(null);
  const [isDeletingReceipt, setIsDeletingReceipt] = React.useState(false);

  const paymentUrl = (salesLogId: string, paymentId: string) =>
    `/api/tenant/stations/${stationId}/sales-logs/${salesLogId}/payments/${paymentId}`;

  const openFor = (next: PaymentLine) => {
    setLine(next);
    setDecision(next.status === "REJECTED" ? "REJECTED" : "APPROVED");
    setReason(next.reason || "");
    setApiError(null);
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!line) return;
    if (reason.trim().length < 5) {
      setApiError("Remarks are required (minimum 5 characters).");
      return;
    }
    setApiError(null);
    setIsSubmitting(true);
    const res = await apiPatch(paymentUrl(line.sourceId || reportId, line.paymentId), {
      status: decision,
      reason: reason.trim(),
    });
    setIsSubmitting(false);
    if (res.error) {
      setApiError(res.error.message);
    } else {
      setOpen(false);
      router.refresh();
    }
  };

  const setReceipt = (paymentId: string, receiptUrl: string | null) => {
    setLine((prev) => (prev && prev.paymentId === paymentId ? { ...prev, receiptUrl } : prev));
  };

  const uploadReceipt = async (file: File) => {
    if (!line) return;
    const { paymentId, sourceId } = line;
    setUploadingPaymentId(paymentId);
    try {
      const publicUrl = await uploadClientFile(file);
      const res = await apiPatch(paymentUrl(sourceId, paymentId), { receiptUrl: publicUrl });
      if (res.error) throw new Error(res.error.message);
      setReceipt(paymentId, publicUrl);
      toast.success("Receipt uploaded successfully.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingPaymentId(null);
    }
  };

  const deleteReceipt = async () => {
    if (!line) return;
    const { paymentId, sourceId } = line;
    setIsDeletingReceipt(true);
    try {
      const res = await apiPatch(paymentUrl(sourceId, paymentId), { receiptUrl: null });
      if (res.error) throw new Error(res.error.message);
      setReceipt(paymentId, null);
      toast.success("Receipt removed successfully.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove receipt.");
    } finally {
      setIsDeletingReceipt(false);
    }
  };

  const changeReason = (value: string) => {
    setReason(value);
    if (apiError) setApiError(null);
  };

  return {
    open,
    setOpen,
    line,
    decision,
    setDecision,
    reason,
    changeReason,
    isSubmitting,
    apiError,
    isUploading: uploadingPaymentId !== null,
    isUploadingThis: line != null && uploadingPaymentId === line.paymentId,
    isDeletingReceipt,
    openFor,
    submit,
    uploadReceipt,
    deleteReceipt,
  };
}

export type PaymentReviewState = ReturnType<typeof usePaymentReview>;
