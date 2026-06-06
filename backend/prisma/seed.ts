import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Domain knowledge for the fictional store "Nimbus Goods".
// Stored in the DB so it can be edited without touching code; injected into the
// system prompt at request time. Keep entries short and factual.
const KNOWLEDGE: Array<{ topic: string; content: string }> = [
  {
    topic: "store_overview",
    content:
      "Nimbus Goods is a small online store selling minimalist home and desk accessories. Prices are in USD.",
  },
  {
    topic: "shipping_policy",
    content:
      "We ship worldwide. Domestic (USA) orders arrive in 3-5 business days; international orders in 7-14 business days. Standard shipping is free on orders over $50; otherwise it is a flat $5 (domestic) or $15 (international). Orders placed before 1pm ET ship the same business day.",
  },
  {
    topic: "returns_refunds",
    content:
      "Returns are accepted within 30 days of delivery for unused items in original packaging. Refunds are issued to the original payment method within 5-7 business days of us receiving the return. Return shipping is free for defective items; otherwise the customer covers return postage. To start a return, ask the customer for their order number.",
  },
  {
    topic: "support_hours",
    content:
      "Human support is available Monday-Friday, 9am-6pm ET. The AI agent is available 24/7. Email: support@nimbusgoods.example.",
  },
  {
    topic: "payment_methods",
    content:
      "We accept Visa, Mastercard, American Express, Apple Pay, and Google Pay. Payments are processed securely; we never store full card numbers.",
  },
  {
    topic: "order_tracking",
    content:
      "Once an order ships, a tracking link is emailed to the customer. If they have not received it within 24 hours of the ship confirmation, ask for their order number and email so a human can follow up.",
  },
];

async function main() {
  for (const item of KNOWLEDGE) {
    await prisma.knowledgeItem.upsert({
      where: { topic: item.topic },
      update: { content: item.content },
      create: item,
    });
  }
  console.log(`Seeded ${KNOWLEDGE.length} knowledge items.`);
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
