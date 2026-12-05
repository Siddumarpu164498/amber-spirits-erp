import { Router } from 'express';
import { parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  businessRulesSchema, companyProfileSchema, getBusinessRules, getCompanyProfile, saveSetting,
} from '../../services/settings.service.js';

const router = Router();

/** Readable by every signed-in user: POS screens need discount limits and receipt details. */
router.get('/business', async (_req, res) => {
  const [rules, company] = await Promise.all([getBusinessRules(), getCompanyProfile()]);
  res.json({ data: { rules, company } });
});

router.put('/business-rules', requirePermission('settings.update'), async (req, res) => {
  const auth = getAuth(req);
  const rules = parse(businessRulesSchema, req.body);
  await saveSetting('business_rules', rules, auth.user.id);
  await logActivity(req, { userId: auth.user.id, action: 'settings.business_rules_updated', entityType: 'setting', details: rules });
  res.json({ data: rules });
});

router.put('/company-profile', requirePermission('settings.update'), async (req, res) => {
  const auth = getAuth(req);
  const profile = parse(companyProfileSchema, req.body);
  await saveSetting('company_profile', profile, auth.user.id);
  await logActivity(req, { userId: auth.user.id, action: 'settings.company_profile_updated', entityType: 'setting' });
  res.json({ data: profile });
});

export default router;
