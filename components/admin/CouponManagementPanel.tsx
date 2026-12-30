"use client";

import { useEffect, useState } from "react";

type CouponRecord = {
  id: string;
  code: string | null;
  code_mode: "shared_code"|"unique_batch"|"auto_apply";
  funding_class: "platform_promo"|"vendor_funded"|"goodwill_credit"|"paid_prepaid_voucher";
  discount_type: "fixed_rand"|"percent"|"free_delivery";
  discount_value_minor: number;
  discount_percent_bps: number;
  status: "draft"|"active"|"paused"|"archived";
  disclosure: string;
  budget_minor: number|null;
  reserved_budget_minor: number;
  redeemed_budget_minor: number;
  valid_from: string|null;
  valid_until: string|null;
  created_at: string;
};
type CouponData = {
  coupons: CouponRecord[];
  redemptions: Array<Record<string,unknown>>;
  identities: Array<Record<string,unknown>>;
  audit: Array<Record<string,unknown>>;
  frozen: boolean;
};

export function CouponManagementPanel() {
  const [active, setActive] = useState<"overview"|"create"|"live"|"fraud"|"ledger">("overview");
  const [data, setData] = useState<CouponData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [freezeReason, setFreezeReason] = useState("");
  const [code, setCode] = useState("");
  const [codeMode, setCodeMode] = useState<"shared_code"|"unique_batch"|"auto_apply">("shared_code");
  const [fundingClass, setFundingClass] = useState<"platform_promo"|"vendor_funded"|"goodwill_credit"|"paid_prepaid_voucher">("platform_promo");
  const [discountType, setDiscountType] = useState<"fixed_rand"|"percent"|"free_delivery">("fixed_rand");
  const [valueMinor, setValueMinor] = useState("2000");
  const [percentBps, setPercentBps] = useState("1000");
  const [maxDiscountMinor, setMaxDiscountMinor] = useState("5000");
  const [minSubtotalMinor, setMinSubtotalMinor] = useState("25000");
  const [budgetMinor, setBudgetMinor] = useState("500000");
  const [validUntil, setValidUntil] = useState("");
  const [disclosure, setDisclosure] = useState("Valid for eligible basket items only. Delivery charges, tips and service fees are excluded unless stated.");
  const [batchPrefix,setBatchPrefix] = useState("CARE");
  const [batchQuantity,setBatchQuantity] = useState("100");
  const [batchCampaignId,setBatchCampaignId] = useState("");
  const [generatedCodes,setGeneratedCodes] = useState<string[]>([]);

  async function load() {
    setError("");
    try {
      const response=await fetch("/api/admin/coupons",{cache:"no-store"});
      const payload=await response.json();
      if (!response.ok) throw new Error(typeof payload?.error==="string"?payload.error:"coupon_admin_data_unavailable");
      setData(payload as CouponData);
    } catch (reason) {
      setError(reason instanceof Error?reason.message:"Coupon data could not be loaded.");
    }
  }

  useEffect(()=>{void load();},[]);

  async function mutate(method:"POST"|"PATCH",body:Record<string,unknown>) {
    setBusy(true);setError("");
    try {
      const response=await fetch("/api/admin/coupons",{method,headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const payload=await response.json();
      if (!response.ok) throw new Error(typeof payload?.error==="string"?payload.error:"Coupon action failed.");
      await load();
      return payload;
    } catch(reason) {
      setError(reason instanceof Error?reason.message:"Coupon action failed.");
      return null;
    } finally {setBusy(false);}
  }

  async function submitCoupon(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disclosure.trim()) {setError("Customer-facing coupon disclosure is required.");return;}
    await mutate("POST",{action:"upsert",payload:{
      code: codeMode==="shared_code"?code.trim().toUpperCase():undefined,
      code_mode:codeMode,funding_class:fundingClass,discount_type:discountType,
      discount_value_minor:Number(valueMinor),discount_percent_bps:Number(percentBps),
      max_discount_minor:Number(maxDiscountMinor),status:"draft",disclosure:disclosure.trim(),
      min_item_subtotal_minor:Number(minSubtotalMinor),
      budget_minor:Number(budgetMinor),
      valid_until:validUntil?new Date(validUntil).toISOString():undefined,
      lifetime_limit:1,daily_limit:0,weekly_limit:0,monthly_limit:0,rolling_30d_limit:0,
      cooldown_minutes:0,kyc_tier:"tier_1_phone_otp",stacking_mode:"exclusive",
      allowed_rails:["instant_eft","payshap","capitec_pay","card","wallet"],allowed_vehicle_classes:["bicycle","motorbike","car","bakkie","truck"],
      reason:"Master Admin coupon creation",
    }});
  }

  async function generateBatch() {
    const payload=await mutate("PATCH",{action:"generate_unique_batch",campaign_id:batchCampaignId,prefix:batchPrefix.trim(),quantity:Number(batchQuantity)});
    if(payload&&Array.isArray(payload.codes)) {
      setGeneratedCodes((payload.codes as unknown[]).filter((code:unknown):code is string=>typeof code==="string"));
    }
  }

  const totalHeld=(data?.redemptions??[]).filter((row)=>row.state==="reserved").reduce((sum,row)=>sum+Number(row.held_discount_minor||0),0);
  const redeemed=(data?.redemptions??[]).filter((row)=>row.state==="redeemed").reduce((sum,row)=>sum+Number(row.final_discount_minor||0),0);

  return <section className="admin-list-card">
    <div className="admin-heading"><div><p className="admin-eyebrow">COUPONS, PROMOTIONS & VOUCHERS</p><h2>Campaign control</h2></div></div>
    {error && <p className="admin-alert" role="alert">{error}</p>}
    <nav className="admin-tabs" role="tablist" aria-label="Coupon management">
      {(["overview","create","live","fraud","ledger"] as const).map((tab)=>
        <button type="button" role="tab" key={tab} aria-selected={active===tab}
          onClick={()=>setActive(tab)}>{tab==="live"?"Live campaigns":tab==="fraud"?"Fraud & KYC":tab.charAt(0).toUpperCase()+tab.slice(1)}</button>)}
    </nav>
    {active==="overview" && <div className="admin-stats">
      <article className="admin-total-card"><span>Active campaigns</span><strong>{data?.coupons.filter((coupon)=>coupon.status==="active").length??0}</strong></article>
      <article className="admin-total-card"><span>Reserved discount</span><strong>R{(totalHeld/100).toFixed(2)}</strong></article>
      <article className="admin-total-card"><span>Redeemed discount</span><strong>R{(redeemed/100).toFixed(2)}</strong></article>
      <article className="admin-total-card"><span>Global promo freeze</span><strong>{data?.frozen?"ON":"OFF"}</strong></article>
      <label className="admin-inline-input">Emergency freeze reason
        <input value={freezeReason} maxLength={500} onChange={(event)=>setFreezeReason(event.target.value)} />
      </label>
      <button type="button" disabled={busy||!freezeReason.trim()} onClick={()=>void mutate("PATCH",{action:"freeze",frozen:!data?.frozen,reason:freezeReason.trim()})}>
        {data?.frozen?"Release promotional freeze":"Activate emergency promo freeze"}
      </button>
    </div>}
    {active==="create" && <form className="admin-control-grid" onSubmit={(event)=>void submitCoupon(event)}>
      <label>Code mode<select value={codeMode} onChange={(event)=>setCodeMode(event.target.value as typeof codeMode)}>
        <option value="shared_code">Shared code</option><option value="unique_batch">Unique batch</option><option value="auto_apply">Auto apply</option>
      </select></label>
      {codeMode==="shared_code" && <label>Coupon code<input value={code} maxLength={80} onChange={(event)=>setCode(event.target.value.toUpperCase())} required /></label>}
      <label>Funding class<select value={fundingClass} onChange={(event)=>setFundingClass(event.target.value as typeof fundingClass)}>
        <option value="platform_promo">Platform funded</option><option value="vendor_funded">Vendor funded</option><option value="goodwill_credit">Goodwill credit</option><option value="paid_prepaid_voucher">Paid prepaid voucher</option>
      </select></label>
      <label>Discount type<select value={discountType} onChange={(event)=>setDiscountType(event.target.value as typeof discountType)}>
        <option value="fixed_rand">Fixed Rand</option><option value="percent">Percentage</option><option value="free_delivery">Free delivery</option>
      </select></label>
      {discountType==="fixed_rand" && <label>Discount (ZAR cents)<input inputMode="numeric" value={valueMinor} onChange={(event)=>setValueMinor(event.target.value)} /></label>}
      {discountType==="percent" && <>
        <label>Discount (basis points)<input inputMode="numeric" value={percentBps} onChange={(event)=>setPercentBps(event.target.value)} /></label>
        <label>Maximum discount (ZAR cents)<input inputMode="numeric" value={maxDiscountMinor} onChange={(event)=>setMaxDiscountMinor(event.target.value)} /></label>
      </>}
      <label>Minimum basket (ZAR cents)<input inputMode="numeric" value={minSubtotalMinor} onChange={(event)=>setMinSubtotalMinor(event.target.value)} /></label>
      <label>Campaign budget (ZAR cents)<input inputMode="numeric" value={budgetMinor} onChange={(event)=>setBudgetMinor(event.target.value)} /></label>
      <label>Expiry (SAST)<input type="datetime-local" value={validUntil} onChange={(event)=>setValidUntil(event.target.value)} /></label>
      <label>Customer disclosure<textarea value={disclosure} maxLength={2000} onChange={(event)=>setDisclosure(event.target.value)} required /></label>
      <button type="submit" disabled={busy}>Create draft campaign</button>
    </form>}
    {active==="live" && <div className="admin-control-grid">
      <section className="admin-control-row">
        <h3>Unique coupon batch</h3>
        <label>Campaign<select value={batchCampaignId} onChange={(event)=>setBatchCampaignId(event.target.value)}>
          <option value="">Select campaign</option>
          {(data?.coupons??[]).filter((coupon)=>coupon.code_mode==="unique_batch").map((coupon)=>
            <option value={coupon.id} key={coupon.id}>{coupon.code||coupon.id}</option>)}
        </select></label>
        <label>Code prefix<input value={batchPrefix} maxLength={20} onChange={(event)=>setBatchPrefix(event.target.value.toUpperCase())}/></label>
        <label>Quantity<input type="number" min="1" max="1000" value={batchQuantity} onChange={(event)=>setBatchQuantity(event.target.value)}/></label>
        <button type="button" disabled={busy||!batchCampaignId||!batchPrefix.trim()}
          onClick={()=>void generateBatch()}>
          Generate unique codes
        </button>
        {generatedCodes.length>0&&<textarea readOnly value={generatedCodes.join("\n")} aria-label="Generated unique coupon codes" />}
      </section>
      {(data?.coupons??[]).map((coupon)=><article className="admin-control-row" key={coupon.id}>
        <strong>{coupon.code||coupon.code_mode}</strong>
        <span>{coupon.status} · {coupon.funding_class} · R{((coupon.discount_value_minor||0)/100).toFixed(2)}</span>
        {coupon.status==="active"&&<button type="button" disabled={busy} onClick={()=>void mutate("PATCH",{action:"pause",id:coupon.id,reason:"Master Admin campaign pause"})}>Pause</button>}
        {(coupon.status==="draft"||coupon.status==="paused")&&<button type="button" disabled={busy} onClick={()=>void mutate("PATCH",{action:"activate",id:coupon.id,reason:"Master Admin campaign activation"})}>Activate</button>}
      </article>)}
    </div>}
    {active==="fraud" && <div className="admin-control-grid">
      {(data?.identities??[]).slice(0,100).map((row,index)=><div className="admin-count-row" key={String(row.id??index)}>
        <span>{String(row.identity_type)} · {String(row.purpose)}</span><strong>Hash protected</strong>
      </div>)}
      {(data?.identities??[]).length===0&&<p>No hashed identity risk records.</p>}
    </div>}
    {active==="ledger" && <div className="admin-control-grid">
      {(data?.redemptions??[]).slice(0,100).map((row,index)=><div className="admin-count-row" key={String(row.id??index)}>
        <span>{String(row.state)} · {String(row.payment_reference??row.idempotency_key)}</span>
        <strong>R{(Number(row.final_discount_minor||row.held_discount_minor||0)/100).toFixed(2)}</strong>
      </div>)}
      {(data?.redemptions??[]).length===0&&<p>No coupon redemption records.</p>}
    </div>}
  </section>;
}
