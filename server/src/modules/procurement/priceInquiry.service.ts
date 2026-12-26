import crypto from "crypto";
import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "../../infrastructure/database/db.js";
import {
  brands,
  itemBrandOfferings,
  itemBrands,
  vendorContacts,
  vendorPriceInquiries,
  vendorPriceInquiryInvitations,
  vendorPriceInquiryResponses,
  vendorPriceLists,
  vendors,
} from "../../infrastructure/database/schema/masters.js";
import { sites } from "../../infrastructure/database/schema/crm.js";
import { companies } from "../../infrastructure/database/schema/organizations.js";
import { companyCommercialSettings } from "../../infrastructure/database/schema/platform.js";
import { procurementRequisitions } from "../../infrastructure/database/schema/procurement.js";
import { projects } from "../../infrastructure/database/schema/projects.js";
import { administratorScope } from "../../core/security/administrator.js";
import { msg91WhatsAppService } from "../../infrastructure/notifications/msg91.js";
import { env } from "../../config/env.js";
import { logger } from "../../core/logger/logger.js";
import { AppError } from "../../core/errors/appError.js";
import type { AuthenticatedPrincipal } from "../auth/auth.types.js";
import type {
  CreatePriceInquiryInput,
  InviteVendorInput,
  PriceInquiryListQuery,
  SubmitPriceResponseInput,
} from "./priceInquiry.schemas.js";

async function generateInquiryCode(companyId: string): Promise<string> {
  const result = await db
    .select({
      maxSeq: sql<number>`coalesce(max(nullif(regexp_replace(${vendorPriceInquiries.inquiryCode}, '[^0-9]', '', 'g'), '')::int), 0)`,
    })
    .from(vendorPriceInquiries)
    .where(eq(vendorPriceInquiries.companyId, companyId));
  const seq = (result[0]?.maxSeq ?? 0) + 1;
  return `PRI-${String(seq).padStart(6, "0")}`;
}

async function enrichInquiryItemsWithBrands(items: any[]): Promise<any[]> {
  const itemIds = items.map((i) => i.itemId).filter(Boolean);
  if (itemIds.length === 0) return items;

  const brandRows = await db
    .select({
      itemId: itemBrands.itemId,
      id: brands.id,
      name: brands.name,
      code: brands.code,
    })
    .from(itemBrands)
    .innerJoin(brands, eq(brands.id, itemBrands.brandId))
    .where(
      and(inArray(itemBrands.itemId, itemIds), eq(brands.status, "active")),
    )
    .orderBy(brands.name);

  const offerings = await db
    .select({
      itemId: itemBrandOfferings.itemId,
      brandId: itemBrandOfferings.brandId,
      manufacturerModel: itemBrandOfferings.manufacturerModel,
      isPreferred: itemBrandOfferings.isPreferred,
    })
    .from(itemBrandOfferings)
    .where(
      and(
        inArray(itemBrandOfferings.itemId, itemIds),
        eq(itemBrandOfferings.status, "active"),
      ),
    );

  const brandsByItem: Record<
    string,
    Array<{
      id: string;
      name: string;
      code?: string;
      model?: string | null;
      isPreferred?: boolean;
    }>
  > = {};
  for (const b of brandRows) {
    const list = brandsByItem[b.itemId] ?? [];
    brandsByItem[b.itemId] = list;
    const offering = offerings.find(
      (o) => o.itemId === b.itemId && o.brandId === b.id,
    );
    list.push({
      id: b.id,
      name: b.name,
      code: b.code,
      model: offering?.manufacturerModel ?? null,
      isPreferred: offering?.isPreferred ?? false,
    });
  }

  return items.map((item) => ({
    ...item,
    eligibleBrands:
      item.itemId && brandsByItem[item.itemId]
        ? brandsByItem[item.itemId]
        : (item.eligibleBrands ?? []),
  }));
}

async function getCompanySenderName(companyId: string): Promise<string> {
  const [settings] = await db
    .select({
      tradeName: companyCommercialSettings.tradeName,
      legalName: companyCommercialSettings.legalName,
    })
    .from(companyCommercialSettings)
    .where(eq(companyCommercialSettings.companyId, companyId))
    .limit(1);
  if (settings?.tradeName?.trim()) return settings.tradeName.trim();
  if (settings?.legalName?.trim()) return settings.legalName.trim();
  const [company] = await db
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  return company?.name?.trim() || "Fire Safety";
}

async function getRequisitionDeliveryContext(
  companyId: string,
  requisitionIds: string[],
): Promise<Map<string, { requiredBy: string; deliveryCity: string | null }>> {
  const uniqueIds = [...new Set(requisitionIds.filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: procurementRequisitions.id,
      requiredBy: procurementRequisitions.requiredBy,
      deliveryLocation: procurementRequisitions.deliveryLocation,
      siteCity: sites.city,
    })
    .from(procurementRequisitions)
    .leftJoin(projects, eq(projects.id, procurementRequisitions.projectId))
    .leftJoin(sites, eq(sites.id, projects.siteId))
    .where(
      and(
        eq(procurementRequisitions.companyId, companyId),
        inArray(procurementRequisitions.id, uniqueIds),
      ),
    );
  const map = new Map<string, { requiredBy: string; deliveryCity: string | null }>();
  for (const row of rows) {
    const city = row.siteCity?.trim() || row.deliveryLocation?.trim() || null;
    map.set(row.id, { requiredBy: row.requiredBy, deliveryCity: city });
  }
  return map;
}

export class PriceInquiryService {
  async createInquiry(
    principal: AuthenticatedPrincipal,
    input: CreatePriceInquiryInput,
    _requestId: string,
  ) {
    if (input.requisitionId) {
      const [requisition] = await db
        .select({ id: procurementRequisitions.id })
        .from(procurementRequisitions)
        .where(
          and(
            eq(procurementRequisitions.companyId, principal.companyId),
            eq(procurementRequisitions.id, input.requisitionId),
            or(
              administratorScope(principal.companyId, principal.userId),
              eq(procurementRequisitions.buyerUserId, principal.userId),
              eq(procurementRequisitions.purchaseManagerUserId, principal.userId),
            )!,
          ),
        );
      if (!requisition) {
        throw new AppError(
          "NOT_FOUND",
          "Requisition not found or not in your scope.",
          404,
        );
      }
    }

    const code = await generateInquiryCode(principal.companyId);
    const [inquiry] = await db
      .insert(vendorPriceInquiries)
      .values({
        companyId: principal.companyId,
        inquiryCode: code,
        title: input.title,
        description: input.description,
        items: input.items,
        status: "active",
        responseDueDate: input.responseDueDate,
        requisitionId: input.requisitionId ?? null,
        createdByUserId: principal.userId,
      })
      .returning();

    if (!inquiry)
      throw new AppError("INTERNAL_ERROR", "Failed to create inquiry.", 500);
    const [companyName, reqMap] = await Promise.all([
      getCompanySenderName(principal.companyId),
      inquiry.requisitionId
        ? getRequisitionDeliveryContext(principal.companyId, [inquiry.requisitionId])
        : Promise.resolve(new Map<string, { requiredBy: string; deliveryCity: string | null }>()),
    ]);
    const reqCtx = inquiry.requisitionId ? reqMap.get(inquiry.requisitionId) : undefined;
    return {
      inquiry: {
        ...inquiry,
        companyName,
        requiredByDate: inquiry.responseDueDate ?? reqCtx?.requiredBy ?? null,
        deliveryCity: reqCtx?.deliveryCity ?? null,
      },
    };
  }

  async listInquiries(
    principal: AuthenticatedPrincipal,
    query: PriceInquiryListQuery,
  ) {
    const { page, pageSize, status, search, requisitionId } = query;
    const offset = (page - 1) * pageSize;

    const conditions = [
      eq(vendorPriceInquiries.companyId, principal.companyId),
    ];
    if (status) conditions.push(eq(vendorPriceInquiries.status, status));
    if (requisitionId) conditions.push(eq(vendorPriceInquiries.requisitionId, requisitionId));
    if (search) {
      conditions.push(
        or(
          ilike(vendorPriceInquiries.title, `%${search}%`),
          ilike(vendorPriceInquiries.inquiryCode, `%${search}%`),
        )!,
      );
    }

    const [items, countResult] = await Promise.all([
      db
        .select()
        .from(vendorPriceInquiries)
        .where(and(...conditions))
        .orderBy(desc(vendorPriceInquiries.createdAt))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(vendorPriceInquiries)
        .where(and(...conditions)),
    ]);

    const [companyName, reqMap] = await Promise.all([
      getCompanySenderName(principal.companyId),
      getRequisitionDeliveryContext(
        principal.companyId,
        items.map((i) => i.requisitionId).filter((id): id is string => Boolean(id)),
      ),
    ]);

    return {
      items: items.map((item) => {
        const reqCtx = item.requisitionId ? reqMap.get(item.requisitionId) : undefined;
        return {
          ...item,
          companyName,
          requiredByDate: item.responseDueDate ?? reqCtx?.requiredBy ?? null,
          deliveryCity: reqCtx?.deliveryCity ?? null,
        };
      }),
      total: countResult[0]?.count ?? 0,
      page,
      pageSize,
    };
  }

  async getInquiry(principal: AuthenticatedPrincipal, inquiryId: string) {
    const [inquiry] = await db
      .select()
      .from(vendorPriceInquiries)
      .where(
        and(
          eq(vendorPriceInquiries.id, inquiryId),
          eq(vendorPriceInquiries.companyId, principal.companyId),
        ),
      );
    if (!inquiry)
      throw new AppError("NOT_FOUND", "Price inquiry not found.", 404);

    const invitations = await db
      .select({
        invitation: vendorPriceInquiryInvitations,
        vendor: {
          id: vendors.id,
          code: vendors.code,
          displayName: vendors.displayName,
          tradeName: vendors.tradeName,
        },
      })
      .from(vendorPriceInquiryInvitations)
      .innerJoin(
        vendors,
        eq(vendorPriceInquiryInvitations.vendorId, vendors.id),
      )
      .where(eq(vendorPriceInquiryInvitations.inquiryId, inquiryId));

    const responses = await db
      .select()
      .from(vendorPriceInquiryResponses)
      .where(eq(vendorPriceInquiryResponses.inquiryId, inquiryId))
      .orderBy(desc(vendorPriceInquiryResponses.submittedAt));

    const vendorIds = [...new Set(invitations.map((i) => i.vendor.id))];
    const [priceListData, primaryContacts, companyName, reqMap, enrichedItems] = await Promise.all([
      vendorIds.length > 0
        ? db
            .select()
            .from(vendorPriceLists)
            .where(
              and(
                eq(vendorPriceLists.companyId, principal.companyId),
                inArray(vendorPriceLists.vendorId, vendorIds),
              ),
            )
        : Promise.resolve([]),
      vendorIds.length > 0
        ? db
            .select({
              vendorId: vendorContacts.vendorId,
              phone: vendorContacts.phone,
            })
            .from(vendorContacts)
            .where(
              and(
                eq(vendorContacts.companyId, principal.companyId),
                inArray(vendorContacts.vendorId, vendorIds),
                eq(vendorContacts.isPrimary, true),
              ),
            )
        : Promise.resolve([]),
      getCompanySenderName(principal.companyId),
      inquiry.requisitionId
        ? getRequisitionDeliveryContext(principal.companyId, [inquiry.requisitionId])
        : Promise.resolve(new Map<string, { requiredBy: string; deliveryCity: string | null }>()),
      enrichInquiryItemsWithBrands((inquiry.items as any[]) ?? []),
    ]);

    const phoneByVendor = new Map<string, string>();
    for (const contact of primaryContacts) {
      if (contact.phone?.trim() && !phoneByVendor.has(contact.vendorId)) {
        phoneByVendor.set(contact.vendorId, contact.phone.trim());
      }
    }
    const reqCtx = inquiry.requisitionId ? reqMap.get(inquiry.requisitionId) : undefined;

    return {
      inquiry: {
        ...inquiry,
        items: enrichedItems,
        companyName,
        requiredByDate: inquiry.responseDueDate ?? reqCtx?.requiredBy ?? null,
        deliveryCity: reqCtx?.deliveryCity ?? null,
      },
      invitations: invitations.map((row) => ({
        ...row,
        vendor: {
          ...row.vendor,
          primaryPhone: row.invitation.whatsappNumber || phoneByVendor.get(row.vendor.id) || null,
        },
      })),
      responses,
      priceListData,
    };
  }

  async inviteVendor(
    principal: AuthenticatedPrincipal,
    inquiryId: string,
    input: InviteVendorInput,
    _requestId: string,
  ) {
    const [inquiry] = await db
      .select()
      .from(vendorPriceInquiries)
      .where(
        and(
          eq(vendorPriceInquiries.id, inquiryId),
          eq(vendorPriceInquiries.companyId, principal.companyId),
        ),
      );
    if (!inquiry)
      throw new AppError("NOT_FOUND", "Price inquiry not found.", 404);

    const [vendor] = await db
      .select()
      .from(vendors)
      .where(
        and(
          eq(vendors.id, input.vendorId),
          eq(vendors.companyId, principal.companyId),
        ),
      );
    if (!vendor) throw new AppError("NOT_FOUND", "Vendor not found.", 404);
    if (vendor.status !== "active") {
      throw new AppError(
        "VALIDATION_ERROR",
        "Only active vendors can be invited to a price inquiry.",
        422,
      );
    }

    let defaultPhone = input.whatsappNumber?.trim() || null;
    let contactName = vendor.displayName;
    if (!defaultPhone) {
      const [primaryContact] = await db
        .select()
        .from(vendorContacts)
        .where(
          and(
            eq(vendorContacts.companyId, principal.companyId),
            eq(vendorContacts.vendorId, vendor.id),
            eq(vendorContacts.isPrimary, true),
          ),
        );
      if (primaryContact?.phone) {
        defaultPhone = primaryContact.phone;
        contactName = primaryContact.name;
      }
    }

    const [existingInvitation] = await db
      .select()
      .from(vendorPriceInquiryInvitations)
      .where(
        and(
          eq(vendorPriceInquiryInvitations.inquiryId, inquiryId),
          eq(vendorPriceInquiryInvitations.companyId, principal.companyId),
          eq(vendorPriceInquiryInvitations.vendorId, input.vendorId),
        ),
      )
      .orderBy(desc(vendorPriceInquiryInvitations.createdAt))
      .limit(1);

    let invitation =
      existingInvitation && existingInvitation.expiresAt > new Date()
        ? existingInvitation
        : undefined;

    if (!invitation) {
      const token = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + input.expiryDays);

      const [created] = await db
        .insert(vendorPriceInquiryInvitations)
        .values({
          inquiryId,
          companyId: principal.companyId,
          vendorId: input.vendorId,
          token,
          whatsappNumber: defaultPhone,
          status: "pending",
          expiresAt,
        })
        .returning();

      if (!created)
        throw new AppError("INTERNAL_ERROR", "Failed to create invitation.", 500);
      invitation = created;
    } else if (defaultPhone && !invitation.whatsappNumber) {
      const [updated] = await db
        .update(vendorPriceInquiryInvitations)
        .set({ whatsappNumber: defaultPhone })
        .where(eq(vendorPriceInquiryInvitations.id, invitation.id))
        .returning();
      if (updated) invitation = updated;
    }

    let msg91Result: { success: boolean; status: string; messageId?: string | null; error?: string } | null = null;
    const submissionUrl = `${env.APP_ORIGIN}/vendor-price/${invitation.token}`;

    if (input.sendMsg91) {
      if (defaultPhone) {
        msg91Result = await msg91WhatsAppService.sendVendorPriceInquiry({
          to: defaultPhone,
          contactName,
          inquiryTitle: inquiry.title,
          submissionUrl,
        });

        if (msg91Result.success) {
          await db
            .update(vendorPriceInquiryInvitations)
            .set({
              status: "sent",
              sentAt: new Date(),
              msg91MessageId: msg91Result.messageId ?? null,
            })
            .where(eq(vendorPriceInquiryInvitations.id, invitation.id));
          invitation.status = "sent";
        }
      } else {
        msg91Result = {
          success: false,
          status: "skipped",
          error: "No WhatsApp or mobile number found on this vendor. Link generated for manual sharing.",
        };
      }
    }

    return { invitation, submissionUrl, msg91Result };
  }

  async sendMsg91(
    principal: AuthenticatedPrincipal,
    inquiryId: string,
    invitationId: string,
  ) {
    const [row] = await db
      .select({
        invitation: vendorPriceInquiryInvitations,
        vendorName: vendors.displayName,
        inquiryTitle: vendorPriceInquiries.title,
      })
      .from(vendorPriceInquiryInvitations)
      .innerJoin(
        vendors,
        eq(vendorPriceInquiryInvitations.vendorId, vendors.id),
      )
      .innerJoin(
        vendorPriceInquiries,
        eq(vendorPriceInquiryInvitations.inquiryId, vendorPriceInquiries.id),
      )
      .where(
        and(
          eq(vendorPriceInquiryInvitations.id, invitationId),
          eq(vendorPriceInquiryInvitations.inquiryId, inquiryId),
          eq(vendorPriceInquiryInvitations.companyId, principal.companyId),
        ),
      );
    if (!row) throw new AppError("NOT_FOUND", "Invitation not found.", 404);

    const { invitation, vendorName, inquiryTitle } = row;
    if (!invitation.whatsappNumber) {
      throw new AppError(
        "VALIDATION_ERROR",
        "No WhatsApp number on this invitation.",
        422,
      );
    }

    const submissionUrl = `${env.APP_ORIGIN}/vendor-price/${invitation.token}`;
    const result = await msg91WhatsAppService.sendVendorPriceInquiry({
      to: invitation.whatsappNumber,
      contactName: vendorName,
      inquiryTitle,
      submissionUrl,
    });

    if (result.success) {
      await db
        .update(vendorPriceInquiryInvitations)
        .set({
          status: "sent",
          sentAt: new Date(),
          msg91MessageId: result.messageId,
        })
        .where(eq(vendorPriceInquiryInvitations.id, invitationId));
    }

    return { result };
  }

  // --- Public: get inquiry details by token ---
  async getPublicInquiry(token: string) {
    const [row] = await db
      .select({
        invitation: vendorPriceInquiryInvitations,
        inquiry: vendorPriceInquiries,
        vendor: {
          id: vendors.id,
          code: vendors.code,
          displayName: vendors.displayName,
          tradeName: vendors.tradeName,
        },
      })
      .from(vendorPriceInquiryInvitations)
      .innerJoin(
        vendorPriceInquiries,
        eq(vendorPriceInquiryInvitations.inquiryId, vendorPriceInquiries.id),
      )
      .innerJoin(
        vendors,
        eq(vendorPriceInquiryInvitations.vendorId, vendors.id),
      )
      .where(eq(vendorPriceInquiryInvitations.token, token));

    if (!row)
      throw new AppError(
        "NOT_FOUND",
        "This invitation link is not valid.",
        404,
      );

    if (row.invitation.expiresAt < new Date()) {
      throw new AppError(
        "VALIDATION_ERROR",
        "This invitation link has expired.",
        410,
      );
    }

    const enrichedItems = await enrichInquiryItemsWithBrands(
      (row.inquiry.items as any[]) ?? [],
    );

    return {
      inquiry: {
        id: row.inquiry.id,
        inquiryCode: row.inquiry.inquiryCode,
        title: row.inquiry.title,
        description: row.inquiry.description,
        items: enrichedItems,
        responseDueDate: row.inquiry.responseDueDate,
      },
      vendor: row.vendor,
      invitationStatus: row.invitation.status,
      expiresAt: row.invitation.expiresAt,
    };
  }

  // --- Public: submit vendor prices ---
  async submitPublicResponse(token: string, input: SubmitPriceResponseInput) {
    const result = await db.transaction(async (tx) => {
      const [invitation] = await tx
        .select()
        .from(vendorPriceInquiryInvitations)
        .where(eq(vendorPriceInquiryInvitations.token, token));

      if (!invitation)
        throw new AppError("NOT_FOUND", "Invitation not found.", 404);
      if (invitation.status === "responded") {
        throw new AppError(
          "CONFLICT",
          "A response has already been submitted for this inquiry.",
          409,
        );
      }
      if (invitation.expiresAt < new Date()) {
        throw new AppError(
          "VALIDATION_ERROR",
          "This invitation link has expired.",
          410,
        );
      }

      const [claimed] = await tx
        .update(vendorPriceInquiryInvitations)
        .set({ status: "responded", respondedAt: new Date() })
        .where(
          and(
            eq(vendorPriceInquiryInvitations.id, invitation.id),
            ne(vendorPriceInquiryInvitations.status, "responded"),
          ),
        )
        .returning();
      if (!claimed) {
        throw new AppError(
          "CONFLICT",
          "A response has already been submitted for this inquiry.",
          409,
        );
      }

      const commonValidUntil = input.rateValidUntil ?? input.validUntil;
      const responseRows = input.responses.map((r) => ({
        invitationId: invitation.id,
        inquiryId: invitation.inquiryId,
        vendorId: invitation.vendorId,
        companyId: invitation.companyId,
        itemRef: r.itemRef,
        unitRate: r.unitRate,
        currency: r.currency,
        leadTimeDays: r.leadTimeDays,
        notes: r.notes,
        moq: r.moq,
        validUntil: r.validUntil ?? commonValidUntil,
      }));

      const inserted = await tx
        .insert(vendorPriceInquiryResponses)
        .values(responseRows)
        .returning();

      // Save/update to vendorPriceLists for future comparison
      if (input.saveToPriceList !== false) {
        for (const r of input.responses) {
          const todayStr = new Date().toISOString().split("T")[0]!;
          const itemId = r.itemRef.itemId;
          if (itemId) {
            const existing = await tx
              .select()
              .from(vendorPriceLists)
              .where(
                and(
                  eq(vendorPriceLists.companyId, invitation.companyId),
                  eq(vendorPriceLists.vendorId, invitation.vendorId),
                  eq(vendorPriceLists.itemId, itemId),
                ),
              );

            if (existing.length > 0) {
              await tx
                .update(vendorPriceLists)
                .set({
                  unitRate: r.unitRate,
                  currency: r.currency,
                  leadTimeDays: r.leadTimeDays ?? existing[0]!.leadTimeDays,
                  effectiveFrom: todayStr,
                  updatedAt: new Date(),
                })
                .where(eq(vendorPriceLists.id, existing[0]!.id));
            } else {
              await tx.insert(vendorPriceLists).values({
                companyId: invitation.companyId,
                vendorId: invitation.vendorId,
                itemId,
                vendorProductName: r.itemRef.itemName,
                unitRate: r.unitRate,
                currency: r.currency,
                leadTimeDays: r.leadTimeDays,
                effectiveFrom: todayStr,
              });
            }
          }
        }
      }

      return { invitation, inserted };
    });

    logger.info(
      {
        inquiryId: result.invitation.inquiryId,
        vendorId: result.invitation.vendorId,
        count: result.inserted.length,
      },
      "Vendor submitted price inquiry responses.",
    );

    return { submitted: result.inserted.length };
  }
}

export const priceInquiryService = new PriceInquiryService();
