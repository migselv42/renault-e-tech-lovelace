import { LitElement, css, html, nothing } from 'lit'
import { CAR_COLORS, DEFAULT_COLOR } from './colors'
import { EDITOR_TYPE } from './const'
import { language, localize } from './localize'
import type { StringKey } from './localize'
import {
  BUTTON_ITEMS,
  BUTTONS_POSITIONS,
  CHARGE_ITEMS,
  CHARGE_LAYOUTS,
  DEFAULT_LOW_BATTERY_THRESHOLD,
  INFO_ITEMS,
} from './types'
import type { HomeAssistant, RenaultR5CardConfig } from './types'

const entity = (domain: string) => ({ entity: { domain } })

const ENTITIES = [
  { name: 'battery_entity', selector: entity('sensor') },
  { name: 'range_entity', selector: entity('sensor') },
  { name: 'mileage_entity', selector: entity('sensor') },
  { name: 'charging_entity', selector: entity('binary_sensor') },
  { name: 'plugged_entity', selector: entity('binary_sensor') },
  { name: 'charging_remaining_time_entity', selector: entity('sensor') },
  { name: 'hvac_entity', selector: entity('binary_sensor') },
  { name: 'last_update_entity', selector: { entity: { domain: 'sensor', device_class: 'timestamp' } } },
  { name: 'start_charge_entity', selector: entity('button') },
  { name: 'start_ac_entity', selector: entity('button') },
  { name: 'flash_lights_entity', selector: entity('button') },
  { name: 'horn_entity', selector: entity('button') },
]

const CHARGE_ENTITIES = [
  'charge_session_cost_entity',
  'charge_last_cost_entity',
  'charge_last_energy_entity',
  'charge_last_distance_entity',
  'charge_last_cost_per_100km_entity',
  'charge_last_consumption_entity',
  'charge_total_cost_entity',
].map((name) => ({ name, selector: entity('sensor') }))

export function buildSchema(hass?: HomeAssistant) {
  const options = (prefix: string, values: readonly string[]) =>
    values.map((value) => ({
      value,
      label: localize(hass, `${prefix}.${value}` as StringKey),
    }))

  return [
    { name: 'name', selector: { text: {} } },
    {
      name: 'color',
      selector: { select: { mode: 'dropdown', options: options('color', CAR_COLORS) } },
    },
    { 
      name: 'custom_image', selector: { text: {} } 
    },
    {
      name: 'show_info',
      selector: { select: { multiple: true, options: options('info', INFO_ITEMS) } },
    },
    {
      name: 'show_buttons',
      selector: { select: { multiple: true, options: options('button', BUTTON_ITEMS) } },
    },
    {
      name: 'show_charge',
      selector: { select: { multiple: true, options: options('charge', CHARGE_ITEMS) } },
    },
    {
      name: 'charge_layout',
      selector: { select: { mode: 'dropdown', options: options('layout', CHARGE_LAYOUTS) } },
    },
    {
      name: 'buttons_position',
      selector: { select: { mode: 'dropdown', options: options('position', BUTTONS_POSITIONS) } },
    },
    {
      name: 'low_battery_threshold',
      selector: { number: { min: 0, max: 100, step: 1, mode: 'box', unit_of_measurement: '%' } },
    },
    {
      type: 'expandable',
      name: 'entities',
      title: localize(hass, 'editor.entities'),
      flatten: true,
      schema: ENTITIES,
    },
    {
      type: 'expandable',
      name: 'charge_entities',
      title: localize(hass, 'editor.charge_entities'),
      flatten: true,
      schema: CHARGE_ENTITIES,
    },
  ]
}

export class RenaultR5CardEditor extends LitElement {
  static properties = {
    hass: { attribute: false },
    _config: { state: true },
    _uploading: { state: true },
  }

  declare hass?: HomeAssistant
  declare _config?: RenaultR5CardConfig
  declare _uploading?: boolean
  
  // Rebuilt only when the language changes: ha-form re-renders (and collapses
  // the entities section) whenever it gets a new schema object.
  private _schema?: { language: string; schema: ReturnType<typeof buildSchema> }

  setConfig(config: RenaultR5CardConfig): void {
    this._config = config
  }

  private _getSchema() {
    const lang = language(this.hass)
    if (this._schema?.language !== lang) {
      this._schema = { language: lang, schema: buildSchema(this.hass) }
    }
    return this._schema.schema
  }

  private _valueChanged(ev: CustomEvent<{ value: RenaultR5CardConfig }>): void {
    ev.stopPropagation()
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config: ev.detail.value },
        bubbles: true,
        composed: true,
      })
    )
  }

  private _emit(config: RenaultR5CardConfig): void {
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config },
        bubbles: true,
        composed: true,
      })
    )
  }

  private async _onFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file || !this._config) return
    this._uploading = true
    try {
      const url = await this._uploadToHa(file).catch(() => this._toDataUrl(file))
      this._emit({ ...this._config, custom_image: url })
    } finally {
      this._uploading = false
    }
  }

  private async _uploadToHa(file: File): Promise<string> {
    if (!this.hass?.fetchWithAuth) throw new Error('No fetchWithAuth')
    const body = new FormData()
    body.append('file', file)
    const res = await this.hass.fetchWithAuth('/api/image/upload', { method: 'POST', body })
    if (!res.ok) throw new Error(`${res.status}`)
    const data = (await res.json()) as { id?: string }
    if (!data.id) throw new Error('Missing id')
    return `/api/image/serve/${data.id}/original`
  }

  private _toDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const img = new Image()
        img.onload = () => {
          const scale = Math.min(1, 800 / img.width)
          const canvas = document.createElement('canvas')
          canvas.width = img.width * scale
          canvas.height = img.height * scale
          canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
          resolve(canvas.toDataURL('image/webp', 0.85))
        }
        img.onerror = reject
        img.src = reader.result as string
      }
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  }
  
  protected render() {
    if (!this.hass || !this._config) return nothing
    // Unset options show their effective default in the form.
    const data = {
      color: DEFAULT_COLOR,
      show_info: [...INFO_ITEMS],
      show_buttons: [...BUTTON_ITEMS],
      show_charge: [...CHARGE_ITEMS],
      charge_layout: CHARGE_LAYOUTS[0],
      buttons_position: BUTTONS_POSITIONS[0],
      low_battery_threshold: DEFAULT_LOW_BATTERY_THRESHOLD,
      ...this._config,
    }
    return html`
      <ha-form
        .hass=${this.hass}
        .data=${data}
        .schema=${this._getSchema()}
        .computeLabel=${(field: { name: string }) =>
          localize(this.hass, `editor.${field.name}` as StringKey) ?? field.name}
        @value-changed=${this._valueChanged}
      ></ha-form>
      <div class="upload-bar">
        <label class="upload-btn">
          ${localize(this.hass, this._uploading ? 'editor.uploading_image' : 'editor.upload_image')}
          <input type="file" accept="image/*" hidden ?disabled=${this._uploading} @change=${this._onFile} />
        </label>
        ${this._config.custom_image
          ? html`<button
              type="button"
              class="clear-btn"
              @click=${() => this._emit({ ...this._config!, custom_image: undefined })}
            >
              ${localize(this.hass, 'editor.clear_image')}
            </button>`
          : nothing}
      </div>
    `
  }

  static styles = css`
    .upload-bar {
      display: flex;
      gap: 8px;
      margin-top: 12px;
    }
    .upload-btn,
    .clear-btn {
      padding: 8px 14px;
      border-radius: 8px;
      border: 1px solid var(--divider-color);
      background: var(--secondary-background-color);
      color: var(--primary-text-color);
      font: inherit;
      font-size: 0.875rem;
      cursor: pointer;
    }
  `
}

if (!customElements.get(EDITOR_TYPE)) {
  customElements.define(EDITOR_TYPE, RenaultR5CardEditor)
}
