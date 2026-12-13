/** Future in-app booking port. Provider links remain the only enabled booking action. */
export interface BookingGateway {
  quote(
    serviceInstanceId: string,
    passengers: { adults: number; children: number },
  ): Promise<{
    quoteId: string;
    currency: string;
    amountMinor: number;
    expiresAt: string;
  }>;
  hold(
    quoteId: string,
    idempotencyKey: string,
  ): Promise<{ holdId: string; expiresAt: string }>;
  order(
    holdId: string,
    paymentReference: string,
    idempotencyKey: string,
  ): Promise<{ orderId: string; status: "pending" | "ticketed" | "failed" }>;
  tickets(orderId: string): Promise<
    {
      ticketId: string;
      status: "issued" | "cancelled";
      privateDocumentUrl?: string;
    }[]
  >;
  cancel(
    orderId: string,
    idempotencyKey: string,
  ): Promise<{ cancellationId: string }>;
  refund(
    cancellationId: string,
  ): Promise<{ status: "pending" | "paid" | "rejected"; amountMinor: number }>;
}
