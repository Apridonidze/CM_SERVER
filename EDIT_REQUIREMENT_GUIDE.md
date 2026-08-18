# Requirement Edit Feature - Implementation Guide

## Overview
This document explains how to add the requirement editing feature to your application. The feature allows users to edit existing requirements and trigger re-matching.

## Backend Implementation ✅ COMPLETE

### New PATCH Endpoint
**Endpoint:** `PATCH /requirements/:id`

**Features:**
- Validates all input fields (same as POST)
- Updates requirement document in MongoDB
- Automatically triggers re-matching if `matchingCriteria` is changed
- Sets `matchingStatus` to "pending" on criteria change
- Enqueues the requirement for matching

**Response:**
```json
{
  "success": true,
  "requirement": { ... },
  "matching": {
    "status": "pending" | "unchanged"
  }
}
```

**Error Responses:**
- `400`: Invalid input or requirement ID
- `404`: Requirement not found or doesn't belong to user
- `500`: Database error

### Updated Fields
- `productName`, `quantity`, `unit`, `description`
- `requiredBy`, `matchingCriteria`
- `specifications`, `targetPrice`, `currency`
- `updatedAt` timestamp

## Frontend Implementation - TODO

### 1. Add Modal to HTML
Add this `<dialog>` element to `public/index.html` before closing `</main>`:

```html
<dialog id="edit-requirement-modal" class="modal">
  <div class="modal-content">
    <div class="modal-header">
      <h2>Edit requirement</h2>
      <button class="modal-close" type="button" aria-label="Close" onclick="document.querySelector('#edit-requirement-modal').close()">×</button>
    </div>
    <form id="edit-requirement-form" class="requirement-grid">
      <div class="panel form-section">
        <div class="section-heading"><span>1</span><div><h2>Product details</h2></div></div>
        <div class="field-grid">
          <label class="field-span-2">Product name<input id="edit-productName" name="productName" placeholder="e.g. Mineral sunscreen lotion" /></label>
          <label>Quantity<input id="edit-quantity" name="quantity" type="number" min="0.01" step="any" placeholder="10000" /></label>
          <label>Unit<select id="edit-unit" name="unit"><option value="">Select unit</option><option value="pieces">Pieces</option><option value="bottles">Bottles</option><option value="units">Units</option><option value="kg">Kilograms</option><option value="liters">Liters</option></select></label>
          <label>Requested delivery date<input id="edit-requiredBy" name="requiredBy" type="date" /></label>
          <label class="field-span-2">Description<textarea id="edit-description" name="description" rows="3" placeholder="Product positioning, packaging, ingredients, or other context"></textarea></label>
        </div>
      </div>

      <div class="panel form-section">
        <div class="section-heading"><span>2</span><div><h2>Hard filters</h2></div></div>
        <div class="field-grid">
          <label>Geography<select id="edit-geography" name="geography" multiple size="5"><option>United States</option><option>Canada</option><option>Mexico</option><option>United Kingdom</option><option>European Union</option><option>France</option><option>Germany</option><option>Italy</option><option>South Korea</option><option>Japan</option><option>China</option><option>Australia</option></select></label>
          <label>Categories<select id="edit-categories" name="categories" multiple size="5"><option>Skincare</option><option>Haircare</option><option>Body Care</option><option>Color Cosmetics</option><option>Suncare</option><option>Lip Care</option><option>Fragrance</option></select></label>
          <label>MOQ bands<select id="edit-moqBands" name="moqBands" multiple size="3"><option value="low">Low</option><option value="standard">Standard</option><option value="high">High</option></select></label>
          <label class="checkbox-field"><input id="edit-otcRequired" name="otcRequired" type="checkbox" /><span><b>OTC capability required</b></span></label>
        </div>
      </div>

      <div class="panel form-section">
        <div class="section-heading"><span>3</span><div><h2>Fit preferences</h2></div></div>
        <div class="field-grid">
          <label>Certifications<select id="edit-certifications" name="certifications" multiple size="5"><option>cGMP</option><option>GMP</option><option>ISO 22716</option><option>ISO 9001</option><option>NSF 455-3</option><option>FDA Registered</option><option>MoCRA Compliant</option><option>TGA GMP</option><option>USDA Organic</option><option>COSMOS</option><option>Ecocert</option><option>Leaping Bunny</option><option>Certified Vegan</option><option>Halal</option><option>Kosher</option></select></label>
          <label>Formats<select id="edit-formats" name="formats" multiple size="7"><optgroup label="Skincare"><option>Serum</option><option>Cleanser</option><option>Cream</option><option>Face Oil</option><option>Mask</option><option>Toner</option><option>Eye Cream</option></optgroup><optgroup label="Haircare"><option>Shampoo</option><option>Conditioner</option><option>Hair Mask</option><option>Scalp Oil</option><option>Hair Treatment</option><option>Styling Cream</option></optgroup><optgroup label="Body care"><option>Body Lotion</option><option>Body Wash</option><option>Body Oil</option><option>Body Scrub</option><option>Hand Cream</option></optgroup><optgroup label="Color cosmetics"><option>Foundation</option><option>Lip Gloss</option><option>Mascara</option><option>Concealer</option><option>Powder</option></optgroup><optgroup label="Sun and lip care"><option>Mineral SPF</option><option>Chemical SPF</option><option>After-sun</option><option>Tinted SPF</option><option>Lip Balm</option><option>Lip Oil</option><option>Lip Mask</option><option>Lip Scrub</option></optgroup><optgroup label="Fragrance"><option>Eau de Parfum</option><option>Body Mist</option><option>Hair Mist</option><option>Solid Perfume</option></optgroup><optgroup label="Other"><option>Aerosol</option></optgroup></select></label>
          <label>Required annual capacity<select id="edit-requiredAnnualCapacity" name="requiredAnnualCapacity"><option value="">Any capacity</option><option value="100000">At least 100,000 units</option><option value="250000">At least 250,000 units</option><option value="500000">At least 500,000 units</option><option value="1000000">At least 1 million units</option><option value="5000000">At least 5 million units</option></select></label>
        </div>
      </div>

      <div class="form-actions">
        <p id="edit-message" class="form-message" role="alert"></p>
        <div style="display: flex; gap: 8px; justify-content: flex-end;">
          <button class="button button-secondary" type="button" onclick="document.querySelector('#edit-requirement-modal').close()">Cancel</button>
          <button class="button button-primary" type="submit">Save changes</button>
        </div>
      </div>
    </form>
  </div>
</dialog>
```

### 2. Add Edit Button to Match Headers
In `public/app.js`, update the `renderMatches()` function to add an edit button:

Change the match-group-header from:
```javascript
<header class="match-group-header">
  <div><h2>${escapeHtml(record.productName)}</h2><p>...</p></div>
  <span class="match-count">...</span>
</header>
```

To:
```javascript
<header class="match-group-header">
  <div><h2>${escapeHtml(record.productName)}</h2><p>...</p></div>
  <div style="display: flex; gap: 8px;">
    <button class="button button-secondary" type="button" onclick="openEditRequirementModal('${record.id}', ${JSON.stringify(record).replace(/'/g, "&apos;")})">Edit</button>
    <span class="match-count">...</span>
  </div>
</header>
```

### 3. Initialize Edit Form Handler
Add to `public/app.js` at the end:

```javascript
import { setupEditFormListener } from "./edit-requirement.js";

setupEditFormListener(api, selectedList, optionalNumber, showNotificationToast, loadMatches);
```

Or include the entire content of `edit-requirement.js` directly in `app.js`.

## Usage Flow

1. **User views matches** - Click the "Edit" button on any requirement
2. **Modal opens** - Form pre-populated with current requirement data
3. **User modifies fields** - Changes criteria, quantities, dates, etc.
4. **User clicks "Save changes"** - Form validates and sends PATCH request
5. **Backend updates requirement** - If criteria changed, queues re-matching
6. **Frontend refreshes** - New matches load automatically
7. **Notification appears** - "Requirement updated and re-matching started"

## Testing Checklist

- [ ] Edit a requirement's product name (no re-match)
- [ ] Edit matching criteria (triggers re-match)
- [ ] Change delivery date (no re-match)
- [ ] Modify certifications filter (triggers re-match)
- [ ] Edit unmatched requirement (triggers re-match)
- [ ] Verify new matches appear after re-matching
- [ ] Test invalid input (should show error)
- [ ] Verify notification appears after save

## Files Modified
- ✅ `src/routes/requirements.ts` - Added PATCH endpoint
- ⏳ `public/index.html` - Add modal dialog
- ⏳ `public/app.js` - Add edit button and form handling
- ✅ `public/edit-requirement.js` - New file with edit logic
