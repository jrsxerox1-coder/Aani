import { Edit2, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  MenuAddon,
  MenuCategory,
  MenuItem,
  MenuVariant,
  PrinterStation,
  RestaurantSettings,
} from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { formatINR } from '../utils/export';

interface MenuViewProps {
  settings: RestaurantSettings;
}

const PRESET_IMAGES = [
  { label: 'No Image', url: '' },
  { label: 'Biryani Photo', url: '/src/assets/images/dish_chicken_biryani_1795957019486.jpg' },
  { label: 'Paneer & Naan Photo', url: '/src/assets/images/dish_paneer_butter_1795957019758.jpg' },
  { label: 'Masala Dosa Photo', url: '/src/assets/images/dish_masala_dosa_1795957020119.jpg' },
  { label: 'Chai & Lassi Photo', url: '/src/assets/images/dish_masala_chai_1795957020851.jpg' },
];

export function MenuView({ settings }: MenuViewProps) {
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [catFilter, setCatFilter] = useState<number | 'All'>('All');
  const [search, setSearch] = useState('');

  // Category modal
  const [showCatModal, setShowCatModal] = useState(false);
  const [catName, setCatName] = useState('');
  const [catStation, setCatStation] = useState<PrinterStation>('Kitchen');

  // Item modal
  const [showItemModal, setShowItemModal] = useState(false);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [catId, setCatId] = useState<number>(0);
  const [price, setPrice] = useState('');
  const [halfPrice, setHalfPrice] = useState('');
  const [happyPrice, setHappyPrice] = useState('');
  const [gstRate, setGstRate] = useState('5');
  const [vegType, setVegType] = useState<'Veg' | 'Non-Veg' | 'Egg'>('Veg');
  const [station, setStation] = useState<PrinterStation>('Kitchen');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isAvailable, setIsAvailable] = useState(true);
  const [isCombo, setIsCombo] = useState(false);
  const [comboText, setComboText] = useState('');
  const [variants, setVariants] = useState<MenuVariant[]>([]);
  const [addons, setAddons] = useState<MenuAddon[]>([]);

  const sym = settings.currency_symbol || '₹';

  const loadData = async () => {
    const [cats, menu] = await Promise.all([
      apiFetch<MenuCategory[]>('/api/categories'),
      apiFetch<MenuItem[]>('/api/menu-items'),
    ]);
    setCategories(cats);
    setItems(menu);
  };

  useEffect(() => {
    void loadData();
    return subscribeCloudSync(['categories', 'menu_items'], () => {
      void loadData();
    });
  }, []);

  const openNewItem = () => {
    setEditing(null);
    setName('');
    setCode(`ITM${Math.floor(100 + Math.random() * 899)}`);
    setCatId(categories[0]?.id || 0);
    setPrice('');
    setHalfPrice('');
    setHappyPrice('');
    setGstRate(String(settings.default_gst_rate || 5));
    setVegType('Veg');
    setStation('Kitchen');
    setDescription('');
    setImageUrl('');
    setIsAvailable(true);
    setIsCombo(false);
    setComboText('');
    setVariants([]);
    setAddons([]);
    setShowItemModal(true);
  };

  const openEditItem = (it: MenuItem) => {
    setEditing(it);
    setName(it.name);
    setCode(it.item_code);
    setCatId(it.category_id);
    setPrice(String(it.price));
    setHalfPrice(it.half_price ? String(it.half_price) : '');
    setHappyPrice(it.happy_hour_price ? String(it.happy_hour_price) : '');
    setGstRate(String(it.gst_rate));
    setVegType(it.veg_type);
    setStation(it.printer_station);
    setDescription(it.description);
    setImageUrl(it.image_url);
    setIsAvailable(it.is_available === 1);
    setIsCombo(it.is_combo === 1);
    try {
      setComboText((JSON.parse(it.combo_items_json || '[]') as string[]).join(', '));
      setVariants(JSON.parse(it.variants_json || '[]'));
      setAddons(JSON.parse(it.addons_json || '[]'));
    } catch {
      setComboText('');
      setVariants([]);
      setAddons([]);
    }
    setShowItemModal(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name,
      item_code: code,
      category_id: catId,
      price: Number(price),
      half_price: halfPrice ? Number(halfPrice) : null,
      happy_hour_price: happyPrice ? Number(happyPrice) : null,
      gst_rate: Number(gstRate),
      veg_type: vegType,
      printer_station: station,
      description,
      image_url: imageUrl,
      is_available: isAvailable,
      is_combo: isCombo,
      combo_items: comboText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      variants,
      addons,
    };
    if (editing) {
      await apiFetch(`/api/menu-items/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await apiFetch('/api/menu-items', { method: 'POST', body: JSON.stringify(payload) });
    }
    setShowItemModal(false);
    await loadData();
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImageUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/categories', {
      method: 'POST',
      body: JSON.stringify({ name: catName, printer_station: catStation, sort_order: categories.length + 1 }),
    });
    setCatName('');
    setShowCatModal(false);
    await loadData();
  };

  const toggleAvailability = async (it: MenuItem) => {
    await apiFetch(`/api/menu-items/${it.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        is_available: it.is_available === 1 ? 0 : 1,
        half_price: it.half_price,
        happy_hour_price: it.happy_hour_price,
      }),
    });
    await loadData();
  };

  const visible = items.filter((it) => {
    if (catFilter !== 'All' && it.category_id !== catFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return it.name.toLowerCase().includes(q) || it.item_code.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Menu Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage dishes, half/full portions, variants, add-ons, GST rates, combos, and happy-hour pricing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCatModal(true)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            + Category
          </button>
          <button
            onClick={openNewItem}
            className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Dish
          </button>
        </div>
      </div>

      {/* Category & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setCatFilter('All')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              catFilter === 'All'
                ? 'bg-slate-900 text-white dark:bg-amber-600'
                : 'bg-white border border-slate-200 text-slate-700 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
            }`}
          >
            All ({items.length})
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setCatFilter(c.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                catFilter === c.id
                  ? 'bg-slate-900 text-white dark:bg-amber-600'
                  : 'bg-white border border-slate-200 text-slate-700 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by dish name or code..."
          className="w-64 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        />
      </div>

      {/* Menu Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3 font-semibold">Item</th>
              <th className="px-4 py-3 font-semibold">Category &amp; Station</th>
              <th className="px-4 py-3 font-semibold text-right">Full / Half</th>
              <th className="px-4 py-3 font-semibold text-right">Happy Hr</th>
              <th className="px-4 py-3 font-semibold text-right">GST</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {visible.map((it) => (
              <tr key={it.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    {it.image_url ? (
                      <img
                        src={it.image_url}
                        alt={it.name}
                        referrerPolicy="no-referrer"
                        className="h-10 w-12 rounded-md object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="flex h-10 w-12 items-center justify-center rounded-md bg-slate-100 font-mono text-[10px] font-semibold text-slate-500 dark:bg-slate-800 shrink-0">
                        {it.item_code}
                      </div>
                    )}
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {it.name} {it.is_combo === 1 ? '· Combo' : ''}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {it.item_code} · {it.veg_type}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                  {it.category_name} · <span className="text-slate-500">{it.printer_station}</span>
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatINR(it.price, sym)}
                  {it.half_price ? <span className="block text-[11px] text-slate-500">Half: {formatINR(it.half_price, sym)}</span> : null}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {it.happy_hour_price ? formatINR(it.happy_hour_price, sym) : '—'}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{it.gst_rate}%</td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => toggleAvailability(it)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      it.is_available === 1
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                        : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400'
                    }`}
                  >
                    {it.is_available === 1 ? 'Available' : 'Unavailable'}
                  </button>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      onClick={() => openEditItem(it)}
                      className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/menu-items/${it.id}`, { method: 'DELETE' });
                        await loadData();
                      }}
                      className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Category Modal */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleAddCategory}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Add Menu Category</h3>
              <button type="button" onClick={() => setShowCatModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="Category Name (e.g. Tandoori, South Indian)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <select
              value={catStation}
              onChange={(e) => setCatStation(e.target.value as PrinterStation)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="Kitchen">Kitchen Printer Station</option>
              <option value="Drinks">Drinks / Bar Printer Station</option>
              <option value="Counter">Billing Counter Station</option>
            </select>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Create Category
            </button>
          </form>
        </div>
      )}

      {/* Dish Modal */}
      {showItemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSaveItem}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {editing ? `Edit ${editing.name}` : 'Add Menu Item'}
              </h3>
              <button type="button" onClick={() => setShowItemModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Item Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Item Code *</label>
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Category *</label>
                <select
                  value={catId}
                  onChange={(e) => setCatId(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Full Price (₹) *</label>
                <input
                  type="number"
                  required
                  step="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Half Price (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={halfPrice}
                  onChange={(e) => setHalfPrice(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Happy Hr Price</label>
                <input
                  type="number"
                  step="0.01"
                  value={happyPrice}
                  onChange={(e) => setHappyPrice(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">GST Rate (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={gstRate}
                  onChange={(e) => setGstRate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Diet Type</label>
                <select
                  value={vegType}
                  onChange={(e) => setVegType(e.target.value as 'Veg' | 'Non-Veg' | 'Egg')}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="Veg">Veg</option>
                  <option value="Non-Veg">Non-Veg</option>
                  <option value="Egg">Egg</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">KOT Station</label>
                <select
                  value={station}
                  onChange={(e) => setStation(e.target.value as PrinterStation)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="Kitchen">Kitchen</option>
                  <option value="Drinks">Drinks</option>
                  <option value="Counter">Counter</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Item Image</label>
                <select
                  value={PRESET_IMAGES.some((p) => p.url === imageUrl) ? imageUrl : 'custom'}
                  onChange={(e) => e.target.value !== 'custom' && setImageUrl(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {PRESET_IMAGES.map((p) => (
                    <option key={p.label} value={p.url}>
                      {p.label}
                    </option>
                  ))}
                  {!PRESET_IMAGES.some((p) => p.url === imageUrl) && <option value="custom">Uploaded Image</option>}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Or Upload Photo:{' '}
                <input type="file" accept="image/*" onChange={handleImageUpload} className="ml-1 text-[11px]" />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={isAvailable} onChange={(e) => setIsAvailable(e.target.checked)} />
                Available
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={isCombo} onChange={(e) => setIsCombo(e.target.checked)} />
                Combo Item
              </label>
            </div>

            {isCombo && (
              <input
                type="text"
                value={comboText}
                onChange={(e) => setComboText(e.target.value)}
                placeholder="Combo items (comma-separated, e.g. 2x Idli, 1x Vada, Sambar)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            )}

            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Dish description..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />

            {/* Variants & Add-ons Builders */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Variants</span>
                  <button
                    type="button"
                    onClick={() => setVariants((prev) => [...prev, { name: '', price_delta: 0 }])}
                    className="text-[11px] font-semibold text-amber-700"
                  >
                    + Add Variant
                  </button>
                </div>
                {variants.map((v, i) => (
                  <div key={i} className="flex gap-1.5">
                    <input
                      type="text"
                      value={v.name}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))
                      }
                      placeholder="Name (e.g. Boneless)"
                      className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <input
                      type="number"
                      value={v.price_delta}
                      onChange={(e) =>
                        setVariants((prev) =>
                          prev.map((x, idx) => (idx === i ? { ...x, price_delta: Number(e.target.value) } : x))
                        )
                      }
                      placeholder="+₹"
                      className="w-16 rounded border border-slate-200 px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setVariants((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-rose-500"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Add-ons</span>
                  <button
                    type="button"
                    onClick={() => setAddons((prev) => [...prev, { name: '', price: 0 }])}
                    className="text-[11px] font-semibold text-amber-700"
                  >
                    + Add Add-on
                  </button>
                </div>
                {addons.map((a, i) => (
                  <div key={i} className="flex gap-1.5">
                    <input
                      type="text"
                      value={a.name}
                      onChange={(e) =>
                        setAddons((prev) => prev.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))
                      }
                      placeholder="Extra Cheese / Gravy"
                      className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <input
                      type="number"
                      value={a.price}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((x, idx) => (idx === i ? { ...x, price: Number(e.target.value) } : x))
                        )
                      }
                      placeholder="₹"
                      className="w-16 rounded border border-slate-200 px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setAddons((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-rose-500"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2.5 text-xs font-semibold text-white hover:bg-amber-700">
              {editing ? 'Update Menu Item' : 'Create Menu Item'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
