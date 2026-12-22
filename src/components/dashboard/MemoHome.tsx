import type { Account } from "../../lib/auth";
import HifzApp from "./hifz/HifzApp";

/**
 * صفحة «الحفظ» داخل لوحة ثمار — تستضيف نظام حفظ القرآن الجديد (HifzApp).
 * النظام الجديد مستقل تمامًا في بياناته ومكوناته عن بقية صفحات التطبيق، ويقرأ
 * بيانات الحفظ القديمة ويرحّلها ترحيلًا نسخيًا مع نسخة احتياطية دون حذفها.
 */
export default function MemoHome({ account }: { account: Account }) {
  return <HifzApp account={account} />;
}
