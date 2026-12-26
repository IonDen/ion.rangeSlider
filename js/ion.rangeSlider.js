// Ion.RangeSlider
// version 2.6.5 Build: 393
// © Denis Ineshin, 2026
// https://github.com/IonDen
//
// Project page:    http://ionden.com/a/plugins/ion.rangeSlider/en.html
// GitHub page:     https://github.com/IonDen/ion.rangeSlider
//
// Released under MIT licence:
// http://ionden.com/a/plugins/licence-en.html
// =====================================================================================================================

;(function(factory) {
    if ((typeof jQuery === 'undefined' || !jQuery) && typeof define === "function" && define.amd) {
        define(["jquery"], function (jQuery) {
            return factory(jQuery, document, window, navigator);
        });
    } else if ((typeof jQuery === 'undefined' || !jQuery) && typeof exports === "object") {
        factory(require("jquery"), document, window, navigator);
    } else {
        factory(jQuery, document, window, navigator);
    }
} (function ($, document, window, navigator, undefined) {
    "use strict";

    // =================================================================================================================
    // Service

    var plugin_count = 0;

    // Globals that execute their argument instead of formatting it (#535 security
    // fix). prettify's string-name resolution must never bind one of these: in
    // values mode with prettify_all_values, prettify is called with raw entries
    // from `values`, so resolving e.g. "eval" would turn slider config into an
    // arbitrary-code-execution sink. execScript is legacy IE's global-eval.
    var prettify_denylist = ["eval", "Function", "setTimeout", "setInterval", "execScript"];

    // The option names that carry a prettify function (or the name of a
    // global one, #535) and share the string-name resolution block in
    // validate() -- prettify_grid and prettify_min_max (#306) are new sinks
    // added alongside the original prettify, so they run through the exact
    // same denylist/resolve/fallback rules rather than a duplicated block.
    var prettify_option_names = ["prettify", "prettify_grid", "prettify_min_max"];

    // IE8 fix
    var is_old_ie = (function () {
        var n = navigator.userAgent,
            r = /msie\s\d+/i,
            v;
        if (n.search(r) > 0) {
            v = r.exec(n).toString();
            v = v.split(" ")[1];
            if (v < 9) {
                $("html").addClass("lt-ie9");
                return true;
            }
        }
        return false;
    } ());
    if (!Function.prototype.bind) {
        Function.prototype.bind = function bind(that) {

            var target = this;
            var slice = [].slice;

            if (typeof target != "function") {
                throw new TypeError();
            }

            var args = slice.call(arguments, 1),
                bound = function () {

                    if (this instanceof bound) {

                        var F = function(){};
                        F.prototype = target.prototype;
                        var self = new F();

                        var result = target.apply(
                            self,
                            args.concat(slice.call(arguments))
                        );
                        if (Object(result) === result) {
                            return result;
                        }
                        return self;

                    } else {

                        return target.apply(
                            that,
                            args.concat(slice.call(arguments))
                        );

                    }

                };

            return bound;
        };
    }
    if (!Array.prototype.indexOf) {
        Array.prototype.indexOf = function(searchElement, fromIndex) {
            var k;
            if (this == null) {
                throw new TypeError('"this" is null or not defined');
            }
            var O = Object(this);
            var len = O.length >>> 0;
            if (len === 0) {
                return -1;
            }
            var n = +fromIndex || 0;
            if (Math.abs(n) === Infinity) {
                n = 0;
            }
            if (n >= len) {
                return -1;
            }
            k = Math.max(n >= 0 ? n : len - Math.abs(n), 0);
            while (k < len) {
                if (k in O && O[k] === searchElement) {
                    return k;
                }
                k++;
            }
            return -1;
        };
    }

    /**
     * #919: reads an element's tabindex attribute as the string it holds, or
     * null when the element has no such attribute. Goes through the attribute
     * node, the same read jQuery 1.8's own propHooks.tabIndex makes, because
     * the tabIndex property answers 0 both for an input with no tabindex
     * attribute and for tabindex="0", and old IE mixes attribute and property
     * in getAttribute(); only the node's "specified" flag says whether the
     * attribute exists.
     *
     * @param {Element} node
     * @returns {string|null}
     */
    function readTabindexAttr(node) {
        var attr = node.getAttributeNode("tabindex");

        return attr && attr.specified ? String(attr.value) : null;
    }



    // =================================================================================================================
    // Template

    var base_html =
        '<span class="irs">' +
        '<span class="irs-line" tabindex="0"></span>' +
        '<span class="irs-min">0</span><span class="irs-max">1</span>' +
        '<span class="irs-from">0</span><span class="irs-to">0</span><span class="irs-single">0</span>' +
        '</span>' +
        '<span class="irs-grid"></span>';

    var single_html =
        '<span class="irs-bar irs-bar--single"></span>' +
        '<span class="irs-shadow shadow-single"></span>' +
        '<span class="irs-handle single"><i></i><i></i><i></i></span>';

    var double_html =
        '<span class="irs-bar"></span>' +
        '<span class="irs-shadow shadow-from"></span>' +
        '<span class="irs-shadow shadow-to"></span>' +
        '<span class="irs-handle from"><i></i><i></i><i></i></span>' +
        '<span class="irs-handle to"><i></i><i></i><i></i></span>';

    var disable_html =
        '<span class="irs-disable-mask"></span>';



    // =================================================================================================================
    // Core

    /**
     * Main plugin constructor
     *
     * @param input {Object} link to base input element
     * @param options {Object} slider config
     * @param plugin_count {Number}
     * @constructor
     */
    var IonRangeSlider = function (input, options, plugin_count) {
        this.VERSION = "2.6.5";
        this.input = input;
        this.plugin_count = plugin_count;
        this.current_plugin = 0;
        this.calc_count = 0;
        this.update_tm = 0;
        this.old_from = 0;
        this.old_to = 0;
        // #985: the pair whose change and input events are being fired right
        // now, null at any other time and once a draw inside a listener has
        // reported another pair. See drawHandles().
        this.sent_from = null;
        this.sent_to = null;
        this.old_min_interval = null;
        this.raf_id = null;
        this.dragging = false;
        this.force_redraw = false;
        this.no_diapason = false;
        this.has_tab_index = true;
        this.is_key = false;
        this.is_update = false;
        this.is_start = true;
        this.is_finish = false;
        this.is_active = false;
        this.is_resize = false;
        this.is_click = false;
        // #507: true from a mousedown/touchstart on a coincident from/to
        // pair (double mode) until the first real pointermove picks a
        // direction, or the press is released with no movement at all --
        // see pointerDown()/pointerMove()/pointerUp(). coincident_pending_x
        // is the pageX read at that mousedown/touchstart.
        this.coincident_pending = false;
        this.coincident_pending_x = 0;
        // #935: press_x is the pageX read at the last mousedown/touchstart
        // that started a drag, or at the last pointermove of that drag
        // (#988); pointer_moved turns true at the first pointermove whose
        // pageX differs from it. Until then the press is "in place":
        // pointerMove() calculates nothing and pointerUp() forces no
        // redraw, so a press that never leaves its position leaves the
        // value where it was (see pointerMove()/pointerUp()). #988: a resize
        // drawn during the hold puts the press "in place" again, at the
        // pointer's last position (see drawHandles()). A track click
        // not drawn yet when the press arrives (#968) is drawn first, by
        // pointerDown(), with the click's own target, so the press starts
        // from the click's value and never recalculates it.
        this.press_x = 0;
        this.pointer_moved = false;
        // #969: true when the press that started the drag was a touchstart
        // (see settleDragWithoutHandlers()).
        this.press_is_touch = false;
        // #507: like coincident_pending above, but for the keyboard path --
        // true only when pointerFocus() just armed its DEFAULT target (no
        // explicit prior click) onto a pair that is coincident right then;
        // re-resolved on every key press while the pair stays coincident
        // and cleared once a press moves a value, see moveByKey().
        this.coincident_key_pending = false;
        // #886: the input's own disabled property, read before the first
        // build. append() overwrites it on every build (update() and reset()
        // included) and destroy() puts this value back, unless the page has
        // changed the property itself since the last build.
        this.input_disabled = input.disabled;
        // #919: the same for the tab order and the readonly state. init() sets
        // tabindex -1 and append() sets readonly on every build; destroy()
        // puts these captures back (tabindex only while the plugin's -1 is
        // still in place, readonly only while it is still true). input_tabindex
        // is the attribute's string, or null when the input has none.
        this.input_tabindex = readTabindexAttr(input);
        this.input_readonly = input.readOnly;
        // #906: an invalid grid_num warns once per slider, although validate() runs again on every update().
        this.grid_num_warned = false;
        // #950: a non-finite min or max warns once per slider, although validate() runs again on every update().
        this.non_finite_range_warned = false;
        // #906: a grid formatter that throws warns once per grid build; appendGrid() resets this.
        this.grid_formatter_warned = false;

        options = options || {};

        // cache for links to all DOM elements
        this.$cache = {
            win: $(window),
            body: $(document.body),
            input: $(input),
            cont: null,
            rs: null,
            min: null,
            max: null,
            from: null,
            to: null,
            single: null,
            bar: null,
            line: null,
            s_single: null,
            s_from: null,
            s_to: null,
            shad_single: null,
            shad_from: null,
            shad_to: null,
            edge: null,
            grid: null,
            grid_labels: []
        };

        // storage for measure variables
        this.coords = {
            // left
            x_gap: 0,
            x_pointer: 0, // null after a resize that kept the target, until it is set again (#988)

            // width
            w_rs: 0,
            w_rs_old: 0,
            w_handle: 0,

            // percents
            p_gap: 0,
            p_gap_left: 0,
            p_gap_right: 0,
            p_step: 0,
            p_pointer: 0,
            p_handle: 0,
            p_single_fake: 0,
            p_single_real: 0,
            p_from_fake: 0,
            p_from_real: 0,
            p_to_fake: 0,
            p_to_real: 0,
            p_bar_x: 0,
            p_bar_w: 0,

            // grid
            grid_gap: 0,
            big_num: 0,
            big: [],
            big_w: [],
            big_p: [],
            big_x: [],
            big_empty: []
        };

        // storage for labels measure variables
        this.labels = {
            // width
            w_min: 0,
            w_max: 0,
            w_from: 0,
            w_to: 0,
            w_single: 0,

            // percents
            p_min: 0,
            p_max: 0,
            p_from_fake: 0,
            p_from_left: 0,
            p_to_fake: 0,
            p_to_left: 0,
            p_single_fake: 0,
            p_single_left: 0
        };



        /**
         * get and validate config
         */
        var $inp = this.$cache.input,
            val = $inp.prop("value"),
            config, config_from_data, prop, i,
            js_values, raw_values, entries, trim_entries, from_index, to_index,
            vals, data_kind, items, j, values_from_array = false;

        // default config
        config = {
            skin: "flat",
            type: "single",

            min: 10,
            max: 100,
            from: null,
            to: null,
            step: 1,
            step_from_min: false,

            min_interval: 0,
            max_interval: 0,
            drag_interval: false,
            drag_over_limit: false,

            values: [],
            values_raw: false,
            p_values: [],

            from_fixed: false,
            from_min: null,
            from_max: null,
            from_shadow: false,

            to_fixed: false,
            to_min: null,
            to_max: null,
            to_shadow: false,

            prettify_enabled: true,
            prettify_separator: " ",
            prettify: null,
            prettify_grid: null,
            prettify_min_max: null,
            prettify_all_values: false,

            force_edges: false,

            keyboard: true,

            grid: false,
            grid_margin: true,
            grid_num: 4,
            grid_snap: false,

            hide_min_max: false,
            hide_from_to: false,

            prefix: "",
            min_prefix: "",
            max_prefix: "",
            postfix: "",
            max_postfix: "",
            decorate_both: true,
            values_separator: " — ",

            input_values_separator: ";",

            disable: false,
            block: false,

            extra_classes: "",

            scope: null,
            onStart: null,
            onChange: null,
            onFinish: null,
            onUpdate: null,
            onInit: null
        };


        // check if base element is input
        if ($inp[0].nodeName !== "INPUT") {
            if (typeof console !== "undefined" && console.warn) {
                console.warn("Base element should be <input>!", $inp[0]);
            }
        }


        // config from data-attributes extends js config
        config_from_data = {
            skin: $inp.data("skin"),
            type: $inp.data("type"),

            min: $inp.data("min"),
            max: $inp.data("max"),
            from: $inp.data("from"),
            to: $inp.data("to"),
            step: $inp.data("step"),
            step_from_min: $inp.data("stepFromMin"),

            min_interval: $inp.data("minInterval"),
            max_interval: $inp.data("maxInterval"),
            drag_interval: $inp.data("dragInterval"),
            drag_over_limit: $inp.data("dragOverLimit"),

            values: $inp.data("values"),
            values_raw: $inp.data("valuesRaw"),

            from_fixed: $inp.data("fromFixed"),
            from_min: $inp.data("fromMin"),
            from_max: $inp.data("fromMax"),
            from_shadow: $inp.data("fromShadow"),

            to_fixed: $inp.data("toFixed"),
            to_min: $inp.data("toMin"),
            to_max: $inp.data("toMax"),
            to_shadow: $inp.data("toShadow"),

            prettify_enabled: $inp.data("prettifyEnabled"),
            prettify_separator: $inp.data("prettifySeparator"),
            prettify: $inp.data("prettify"),
            prettify_grid: $inp.data("prettifyGrid"),
            prettify_min_max: $inp.data("prettifyMinMax"),
            prettify_all_values: $inp.data("prettifyAllValues"),

            force_edges: $inp.data("forceEdges"),

            keyboard: $inp.data("keyboard"),

            grid: $inp.data("grid"),
            grid_margin: $inp.data("gridMargin"),
            grid_num: $inp.data("gridNum"),
            grid_snap: $inp.data("gridSnap"),

            hide_min_max: $inp.data("hideMinMax"),
            hide_from_to: $inp.data("hideFromTo"),

            prefix: $inp.data("prefix"),
            min_prefix: $inp.data("minPrefix"),
            max_prefix: $inp.data("maxPrefix"),
            postfix: $inp.data("postfix"),
            max_postfix: $inp.data("maxPostfix"),
            decorate_both: $inp.data("decorateBoth"),
            values_separator: $inp.data("valuesSeparator"),

            input_values_separator: $inp.data("inputValuesSeparator"),

            disable: $inp.data("disable"),
            block: $inp.data("block"),

            extra_classes: $inp.data("extraClasses")
        };
        // #920: jQuery's .data() turns attribute text that looks like a number,
        // a boolean or JSON into that type (data-values="10" is the number 10,
        // "true" a boolean, '["a","b"]' an array), and none of those has
        // .split(). A number or boolean goes back to the text it came from
        // and is split on the commas. A JSON array is used element by element,
        // each element one entry as text, so an entry can hold a comma
        // ('["1,000","2,000"]' is two entries); an empty array is not set. A
        // number element is already a number when jQuery hands it over, so
        // [20.0] reads as "20"; a quoted element keeps its text ("20.0").
        // The list is a fresh array, the page's own array is never changed,
        // and values_from_array remembers that the list came from an array:
        // under values_raw such entries are not trimmed (below and in the
        // #880 lookup).
        // Anything else that is not a string (null, a JSON object) is not set
        // either: it becomes undefined and the strip below drops it, so the
        // slider is built without a values list from the attribute and a
        // `values` option passed in JavaScript still applies. Object.prototype
        // .toString detects the array: Array.isArray is ES5 and $.isArray is
        // gone in jQuery 4.
        vals = config_from_data.values;
        data_kind = Object.prototype.toString.call(vals);
        if (data_kind === "[object Array]") {
            values_from_array = true;
            items = [];
            for (j = 0; j < vals.length; j++) {
                items.push(String(vals[j]));
            }
            config_from_data.values = items.length ? items : undefined;
        } else {
            if (data_kind === "[object Number]" || data_kind === "[object Boolean]") {
                vals = String(vals);
            } else if (data_kind !== "[object String]") {
                vals = undefined;
            }
            config_from_data.values = vals && vals.split(",");
        }

        for (prop in config_from_data) {
            if (config_from_data.hasOwnProperty(prop)) {
                // #681: for every other option "" means "not set", but for
                // prettify_separator an empty string is itself a meaningful
                // value (it disables the thousands separator), so it is the
                // one key excepted from the empty-string strip below.
                if (config_from_data[prop] === undefined || (config_from_data[prop] === "" && prop !== "prettify_separator")) {
                    delete config_from_data[prop];
                }
            }
        }


        // input value extends default config
        if (val !== undefined && val !== "") {
            val = val.split(config_from_data.input_values_separator || options.input_values_separator || ";");

            // #880, and values given through data-values: in values mode each
            // half of the input value names an entry of the list the slider
            // will hold. data-values wins the merge below, so its list is
            // searched when given and the JS values array only otherwise; the
            // old lookup further down reads the JS array only when it is that
            // list. Each half is looked up as text before the numeric conversion
            // below, which turns "20" into a number that an array of strings
            // never holds (#880). data-values entries from the comma split are
            // compared trimmed when values_raw is on; entries from a JSON array
            // are compared untrimmed (a number element as the text of its
            // number). With values_raw off a
            // number-like entry is also matched by the text of the number
            // validate() will hold it as. values_raw is resolved as after the
            // data-* merge: data-values-raw before the JS option. A half that
            // names no entry falls back to the lookup below.
            js_values = !config_from_data.values && !!(options.values && options.values.length);
            raw_values = config_from_data.values_raw !== undefined ? config_from_data.values_raw : options.values_raw;
            if (js_values) {
                entries = options.values;
            } else if (config_from_data.values) {
                entries = config_from_data.values;
                trim_entries = raw_values && !values_from_array;
            }
            from_index = this.findValueIndex(val[0], entries, trim_entries, !raw_values);
            to_index = this.findValueIndex(val[1], entries, trim_entries, !raw_values);

            if (val[0] && val[0] == +val[0]) {
                val[0] = +val[0];
            }
            if (val[1] && val[1] == +val[1]) {
                val[1] = +val[1];
            }

            if (js_values) {
                config.from = val[0] && options.values.indexOf(val[0]);
                config.to = val[1] && options.values.indexOf(val[1]);
            } else {
                config.from = val[0] && +val[0];
                config.to = val[1] && +val[1];
            }

            if (from_index !== -1) {
                config.from = from_index;
            }
            if (to_index !== -1) {
                config.to = to_index;
            }
        }



        // js config extends default config
        $.extend(config, options);


        // data config extends config
        $.extend(config, config_from_data);

        // #505: data-values is a comma-separated string, so "10, 20, 30"
        // carries a leading space into every entry after the first. With
        // values_raw on those spaces would reach from_value, the input and
        // the labels, so the split entries are trimmed here, once the option
        // has been resolved from the data attribute and the JS option in the
        // usual order (an empty data-values-raw attribute means "not set",
        // like every other data-* option). Only entries that came from the
        // comma split are trimmed, and only when values_raw is on: a JS
        // values array and the entries of a JSON array in data-values (#920)
        // are not trimmed (a number element of that array has already lost
        // its text to jQuery's parsing).
        if (config_from_data.values && config.values_raw && !values_from_array) {
            for (i = 0; i < config.values.length; i++) {
                config.values[i] = config.values[i].replace(/^\s+|\s+$/g, "");
            }
        }

        this.options = config;



        // validate config, to be sure that all data types are correct
        this.update_check = {};
        this.validate();



        // default result object, returned to callbacks
        this.result = {
            input: this.$cache.input,
            slider: null,

            min: this.options.min,
            max: this.options.max,

            from: this.options.from,
            from_percent: 0,
            from_value: null,
            from_min: this.options.from_min,
            from_max: this.options.from_max,

            to: this.options.to,
            to_percent: 0,
            to_value: null,
            to_min: this.options.to_min,
            to_max: this.options.to_max
        };



        this.init();
    };

    IonRangeSlider.prototype = {

        /**
         * Starts or updates the plugin instance
         *
         * @param [is_update] {boolean}
         */
        init: function (is_update) {
            this.no_diapason = false;
            this.coords.p_step = this.convertToPercent(this.options.step, true);

            this.target = "base";
            // #507: init() re-runs on update()/reset() (remove() + init(),
            // not the constructor), so a flag left armed by a press or focus
            // from before the re-init -- e.g. a still-pending
            // coincident_key_pending from a focus that happened just before
            // an update() call -- must not survive into the rebuilt
            // instance's own $cache handles.
            this.coincident_pending = false;
            this.coincident_pending_x = 0;
            this.coincident_key_pending = false;

            this.toggleInput();
            this.append();
            this.setMinMax();

            if (is_update) {
                this.force_redraw = true;
                this.calc(true);

                // callbacks called
                this.callOnUpdate();
            } else {
                this.force_redraw = true;
                this.calc(true);

                // callbacks called
                this.callOnStart();
            }

            if (!is_update) {
                this.drawHandles();

                // #888: a slider drawn here has settled its pair twice by now
                // (calc() above, then drawHandles()'s first draw), and onInit
                // reports the second; the second can move a percent that
                // started off the step scale. A slider with no width to draw
                // on settles it a second time here, so its onInit carries
                // what a drawn slider's does.
                if (!this.coords.w_rs) {
                    this.target = "base";
                    this.calc(true);
                }

                this.callOnInit();
            }

            this.updateScene();
        },

        /**
         * Appends slider template to a DOM
         */
        append: function () {
            var container_html = '<span class="irs irs--' + this.options.skin + ' js-irs-' + this.plugin_count + ' ' + this.options.extra_classes + '"></span>';
            this.$cache.input.before(container_html);
            this.$cache.input.prop("readonly", true);
            this.$cache.cont = this.$cache.input.prev();
            this.result.slider = this.$cache.cont;

            this.$cache.cont.html(base_html);
            this.$cache.rs = this.$cache.cont.find(".irs");
            this.$cache.min = this.$cache.cont.find(".irs-min");
            this.$cache.max = this.$cache.cont.find(".irs-max");
            this.$cache.from = this.$cache.cont.find(".irs-from");
            this.$cache.to = this.$cache.cont.find(".irs-to");
            this.$cache.single = this.$cache.cont.find(".irs-single");
            this.$cache.line = this.$cache.cont.find(".irs-line");
            this.$cache.grid = this.$cache.cont.find(".irs-grid");

            if (this.options.type === "single") {
                this.$cache.cont.append(single_html);
                this.$cache.bar = this.$cache.cont.find(".irs-bar");
                this.$cache.edge = this.$cache.cont.find(".irs-bar-edge");
                this.$cache.s_single = this.$cache.cont.find(".single");
                this.$cache.from[0].style.visibility = "hidden";
                this.$cache.to[0].style.visibility = "hidden";
                this.$cache.shad_single = this.$cache.cont.find(".shadow-single");
            } else {
                this.$cache.cont.append(double_html);
                this.$cache.bar = this.$cache.cont.find(".irs-bar");
                this.$cache.s_from = this.$cache.cont.find(".from");
                this.$cache.s_to = this.$cache.cont.find(".to");
                this.$cache.shad_from = this.$cache.cont.find(".shadow-from");
                this.$cache.shad_to = this.$cache.cont.find(".shadow-to");

                this.setTopHandler();
            }

            if (this.options.hide_from_to) {
                this.$cache.from[0].style.display = "none";
                this.$cache.to[0].style.display = "none";
                this.$cache.single[0].style.display = "none";
            }

            this.appendGrid();

            if (this.options.disable) {
                this.appendDisableMask();
                this.$cache.input[0].disabled = true;
                this.settleDragWithoutHandlers();
            } else {
                this.$cache.input[0].disabled = false;
                this.removeDisableMask();
                this.bindEvents();
            }

            // block only if not disabled
            if (!this.options.disable) {
                if (this.options.block) {
                    this.appendDisableMask();
                } else {
                    this.removeDisableMask();
                }
            }

            if (this.options.drag_interval) {
                this.$cache.bar[0].style.cursor = "ew-resize";
            }
        },

        /**
         * Determine which handler has a priority
         * works only for double slider type
         */
        setTopHandler: function () {
            var min = this.options.min,
                max = this.options.max,
                from = this.options.from,
                to = this.options.to;

            if (from > min && to === max) {
                this.$cache.s_from.addClass("type_last");
            } else if (to < max) {
                this.$cache.s_to.addClass("type_last");
            }
        },

        /**
         * Determine which handles was clicked last
         * and which handler should have hover effect
         *
         * @param target {String}
         */
        changeLevel: function (target) {
            switch (target) {
                case "single":
                    this.coords.p_gap = this.toFixed(this.coords.p_pointer - this.coords.p_single_fake);
                    this.$cache.s_single.addClass("state_hover");
                    break;
                case "from":
                    this.coords.p_gap = this.toFixed(this.coords.p_pointer - this.coords.p_from_fake);
                    this.$cache.s_from.addClass("state_hover");
                    this.$cache.s_from.addClass("type_last");
                    this.$cache.s_to.removeClass("type_last");
                    break;
                case "to":
                    this.coords.p_gap = this.toFixed(this.coords.p_pointer - this.coords.p_to_fake);
                    this.$cache.s_to.addClass("state_hover");
                    this.$cache.s_to.addClass("type_last");
                    this.$cache.s_from.removeClass("type_last");
                    break;
                case "both":
                    // #319: captured in REAL percent (matching
                    // p_from_real/p_to_real, the space calc()'s "both" case
                    // adds them into), not fake percent (p_from_fake/
                    // p_to_fake use the handle-width-compressed space). With
                    // a non-zero handle width the two spaces differ, so a
                    // fake-percent gap added onto a real-percent pointer
                    // position doesn't reproduce the actual gap -- it makes
                    // the resolved pair drift below the true position by
                    // roughly (p_handle / 100) * (to - from), most visibly
                    // as a step backward on the very first tick of a drag.
                    this.coords.p_gap_left = this.toFixed(this.convertToRealPercent(this.coords.p_pointer) - this.coords.p_from_real);
                    this.coords.p_gap_right = this.toFixed(this.coords.p_to_real - this.convertToRealPercent(this.coords.p_pointer));
                    this.$cache.s_to.removeClass("type_last");
                    this.$cache.s_from.removeClass("type_last");
                    break;
            }
        },

        /**
         * Then slider is disabled
         * appends extra layer with opacity
         */
        appendDisableMask: function () {
            this.$cache.cont.append(disable_html);
            this.$cache.cont.addClass("irs-disabled");
        },

        /**
         * Then slider is not disabled
         * remove disable mask
         */
        removeDisableMask: function () {
            this.$cache.cont.remove(".irs-disable-mask");
            this.$cache.cont.removeClass("irs-disabled");
        },

        /**
         * Remove slider instance
         * and unbind all events
         */
        remove: function () {
            this.$cache.cont.remove();
            this.$cache.cont = null;

            this.$cache.line.off("keydown.irs_" + this.plugin_count);

            this.$cache.body.off("touchmove.irs_" + this.plugin_count);
            this.$cache.body.off("mousemove.irs_" + this.plugin_count);

            this.$cache.win.off("touchend.irs_" + this.plugin_count);
            this.$cache.win.off("mouseup.irs_" + this.plugin_count);

            if (is_old_ie) {
                this.$cache.body.off("mouseup.irs_" + this.plugin_count);
                this.$cache.body.off("mouseleave.irs_" + this.plugin_count);
            }

            this.$cache.grid_labels = [];
            this.coords.big = [];
            this.coords.big_w = [];
            this.coords.big_p = [];
            this.coords.big_x = [];
            this.coords.big_empty = [];

            cancelAnimationFrame(this.raf_id);
        },

        /**
         * #969: ends a drag that is held, without a callback. Called by
         * settleDragWithoutHandlers() and by destroy(). Does nothing unless
         * is_active is set: a release that pointerUp() is handling has cleared
         * it, and that drag's onFinish must go out. Clears p_gap (the press's
         * offset inside the handle) and, on IE8, the "unselectable" flag that
         * pointerDown() set on every element.
         */
        endDrag: function () {
            if (!this.is_active) {
                return;
            }

            this.is_active = false;
            this.dragging = false;
            this.coords.p_gap = 0;

            if (is_old_ie) {
                $("*").prop("unselectable", false);
            }
        },

        /**
         * #969: runs when a rebuild binds no handlers (a disabled slider, or
         * one of the three kinds in the bindEvents() doc comment) while a drag
         * is held. A mouse drag then ends at the release, through a listener
         * that calls no callback; remove() unbinds it, so a later rebuild that
         * binds the real handlers puts pointerUp() back in charge. A touch drag
         * ends here at once: the browser sends touchmove and touchend to the
         * element the touch started on, update() removed it, and the window
         * never sees the lift (measured in Chromium with real touch input).
         */
        settleDragWithoutHandlers: function () {
            if (!this.is_active) {
                return;
            }

            if (this.press_is_touch) {
                this.endDrag();
                return;
            }

            this.$cache.win.on("mouseup.irs_" + this.plugin_count, this.endDrag.bind(this));

            // IE8 hears the release on the body, and the plugin already
            // treats leaving the body as the release (see bindEvents()).
            if (is_old_ie) {
                this.$cache.body.on("mouseup.irs_" + this.plugin_count, this.endDrag.bind(this));
                this.$cache.body.on("mouseleave.irs_" + this.plugin_count, this.endDrag.bind(this));
            }
        },

        /**
         * bind all slider events
         *
         * #896: a slider whose min and max are the same finite number (a
         * zero value range, or a values array with one entry) gets the same
         * handlers as any other. It has nowhere to move, but a press, a
         * click or a key press on it is an interaction that ends, and each
         * fires onFinish.
         *
         * Three kinds of slider bind no handler of their own:
         * - a value range that is not a number: validate() turns a min or
         *   max such as "abc" or "1,000" into NaN, and a non-finite min or
         *   max (Infinity, -Infinity or NaN) has no scale to move on
         *   either (#950). Such a slider stays inert;
         * - a zero value range whose min and max are not the same number,
         *   such as false and 0 (validate() converts only strings);
         * - a blocked slider with a zero value range: it binds no handler. Since
         *   #921 a blocked slider drops every pointer and key press itself, so
         *   the handlers it does not bind would answer nothing anyway.
         * All three stay inert as in 2.6.0, except that a mouse drag held
         * through the rebuild gets a release listener that fires no callback
         * (see settleDragWithoutHandlers()).
         *
         * A disabled slider never reaches this method (see append()). A
         * blocked slider with a value range does bind them, and key(),
         * pointerDown() and pointerClick() drop every press while block is
         * on (#890, #921): the mask covers the slider's own width only, so a
         * value label that sticks out past it still receives presses.
         */
        bindEvents: function () {
            var range = this.options.max - this.options.min;

            if (this.options.min === Infinity || this.options.min === -Infinity ||
                    this.options.max === Infinity || this.options.max === -Infinity || isNaN(range) ||
                    (range === 0 && (this.options.block ||
                    typeof this.options.min !== "number" || this.options.min !== this.options.max))) {
                this.settleDragWithoutHandlers();
                return;
            }

            this.$cache.body.on("touchmove.irs_" + this.plugin_count, this.pointerMove.bind(this));
            this.$cache.body.on("mousemove.irs_" + this.plugin_count, this.pointerMove.bind(this));

            this.$cache.win.on("touchend.irs_" + this.plugin_count, this.pointerUp.bind(this));
            this.$cache.win.on("mouseup.irs_" + this.plugin_count, this.pointerUp.bind(this));

            this.$cache.line.on("touchstart.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
            this.$cache.line.on("mousedown.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));

            this.$cache.line.on("focus.irs_" + this.plugin_count, this.pointerFocus.bind(this));

            if (this.options.drag_interval && this.options.type === "double") {
                this.$cache.bar.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "both"));
                this.$cache.bar.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "both"));
            } else {
                this.$cache.bar.on("touchstart.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
                this.$cache.bar.on("mousedown.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
            }

            if (this.options.type === "single") {
                this.$cache.single.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "single"));
                this.$cache.s_single.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "single"));
                this.$cache.shad_single.on("touchstart.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));

                this.$cache.single.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "single"));
                this.$cache.s_single.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "single"));
                this.$cache.edge.on("mousedown.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
                this.$cache.shad_single.on("mousedown.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
            } else {
                this.$cache.single.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, null));
                this.$cache.single.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, null));

                this.$cache.from.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "from"));
                this.$cache.s_from.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "from"));
                this.$cache.to.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "to"));
                this.$cache.s_to.on("touchstart.irs_" + this.plugin_count, this.pointerDown.bind(this, "to"));
                this.$cache.shad_from.on("touchstart.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
                this.$cache.shad_to.on("touchstart.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));

                this.$cache.from.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "from"));
                this.$cache.s_from.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "from"));
                this.$cache.to.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "to"));
                this.$cache.s_to.on("mousedown.irs_" + this.plugin_count, this.pointerDown.bind(this, "to"));
                this.$cache.shad_from.on("mousedown.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
                this.$cache.shad_to.on("mousedown.irs_" + this.plugin_count, this.pointerClick.bind(this, "click"));
            }

            if (this.options.keyboard) {
                this.$cache.line.on("keydown.irs_" + this.plugin_count, this.key.bind(this, "keyboard"));
            }

            if (is_old_ie) {
                this.$cache.body.on("mouseup.irs_" + this.plugin_count, this.pointerUp.bind(this));
                this.$cache.body.on("mouseleave.irs_" + this.plugin_count, this.pointerUp.bind(this));
            }
        },

        /**
         * Focus with tabIndex
         *
         * Only arms keyboard control (current_plugin/target) so key() and
         * moveByKey() have a handle to act on -- it must not simulate a
         * click. A synthesized click here previously fired onChange/onFinish
         * for a value that never moved whenever focus arrived with no target
         * already set -- a bare Tab, a programmatic .focus(), or a focus
         * after a rebuild had nulled this.target (#742).
         *
         * #988: a width that is not drawn yet is drawn first, as the timer
         * would. A slider built or updated while hidden still has its
         * geometry pass waiting in this.target ("base_geometry"), so the
         * default below would not be set. That draw can run page code (a
         * change listener, the callbacks of an earlier click or key), which
         * may destroy the slider.
         *
         * @param e {Object} event object
         */
        pointerFocus: function (e) {
            if (this.hasUndrawnWidth()) {
                this.updateScene();

                if (!this.options) {
                    return;
                }
            }

            if (!this.target) {
                this.current_plugin = this.plugin_count;
                this.target = this.options.type === "single" ? "single" : "from";

                // #507: this default target is a guess (no explicit prior
                // click chose it) -- if the pair happens to be coincident
                // right now, "from" may be the buried handle the user can
                // never actually reach with it. Let the key presses that
                // follow resolve that, mirroring the mouse path's own
                // coincident_pending (see moveByKey()). An assignment, not
                // just a conditional "= true": defensive, so a focus that
                // does NOT qualify (single mode, or a non-coincident pair)
                // never leaves an older value in place. The ARMING check runs
                // only here (the resolution in moveByKey() is per press), so a
                // pair that only becomes coincident through legitimate,
                // already-armed keyboard movement -- e.g. stepping "from" up
                // until it meets "to" -- keeps clamping there exactly as
                // before (#302); that instance never had a "wrong default"
                // problem to begin with.
                this.coincident_key_pending = this.options.type !== "single" && this.result.from === this.result.to;
            }
        },

        /**
         * Mousemove or touchmove
         * only for handlers
         *
         * @param e {Object} event object
         */
        pointerMove: function (e) {
            if (!this.dragging) {
                return;
            }

            // #988: a move is calculated with the width last measured, so a
            // width that is not drawn yet is drawn first, as in pointerDown().
            // Page code in that draw can rebuild or destroy the slider (the
            // elements this drag holds are gone then) or end the press.
            if (this.hasUndrawnWidth()) {
                var cont = this.$cache.cont;

                this.updateScene();

                if (this.$cache.cont !== cont || !this.dragging) {
                    return;
                }
            }

            var x = e.pageX || e.originalEvent.touches && e.originalEvent.touches[0].pageX,
                hit_target;

            // #935: a move event that reports the press position is not
            // movement -- the pointer has not left the handle. Calculating it
            // would recompute the pressed handle from its own position, which
            // can sit between two step positions (a start value, a value set
            // by update(), a scale whose min is half a step off the grid),
            // and the step rounding would move it to the next one. Decided by
            // x, as the #507 resolution below is, not by an event having
            // arrived. From the first x that differs the press is a drag, even
            // if the pointer comes back to the press position, until a resize
            // is drawn (#988): the pointer's last position then counts as the
            // press position (press_x follows every move), and the handle
            // stays where the resize put it until the pointer leaves it.
            if (!this.pointer_moved) {
                if (x === this.press_x) {
                    return;
                }
                this.pointer_moved = true;
            }

            this.press_x = x;
            this.coords.x_pointer = x - this.coords.x_gap;

            // #507: resolve which handle a coincident-pair press actually
            // meant to grab from the direction of the first real movement --
            // moving right means "to", moving left means "from" -- EXCEPT
            // when that handle is fixed, in which case the other (non-fixed)
            // handle is chosen instead, regardless of which handle was
            // actually hit: e.g. with to_fixed, a hit on "to" that then
            // moves right still resolves to "from" (mirrors chooseHandle()'s
            // own from_fixed/to_fixed ternary). changeLevel() re-arms
            // .type_last/state_hover and p_gap for the resolved handle, same
            // as a fresh pointerDown on it would; if that resolved handle
            // differs from the one actually hit, the hit handle's own
            // state_hover (added by pointerDown()'s own changeLevel() call)
            // is removed below, since changeLevel() only ever adds hover to
            // its target and never clears a different handle's.
            if (this.coincident_pending && x !== this.coincident_pending_x) {
                hit_target = this.target;
                this.target = x > this.coincident_pending_x ?
                    (this.options.to_fixed ? "from" : "to") :
                    (this.options.from_fixed ? "to" : "from");
                this.coincident_pending = false;
                this.changeLevel(this.target);

                if (this.target !== hit_target) {
                    (hit_target === "to" ? this.$cache.s_to : this.$cache.s_from).removeClass("state_hover");
                }
            }

            this.calc();
        },

        /**
         * Mouseup or touchend
         * only for handlers
         *
         * @param e {Object} event object
         */
        pointerUp: function (e) {
            if (this.current_plugin !== this.plugin_count) {
                return;
            }

            if (this.is_active) {
                this.is_active = false;
            } else {
                return;
            }

            this.$cache.cont.find(".state_hover").removeClass("state_hover");

            // #935: the redraw a release forces calculates the pressed handle
            // from the pointer position (target is still set), which for a
            // handle that never moved is its own position and can change the
            // value. A press in place has nothing to settle, so the release
            // forces no redraw of its own: updateScene() below draws only
            // what is still pending (a key, a resize, a click), and onFinish
            // still fires. target stays as pointerDown() set it, so the arrow
            // keys move the pressed handle, and every later forced redraw
            // (init(), a resize, pointerClick()) sets its own target first,
            // so none can replay a stale one (a resize puts this one back
            // after its calculation, #988). A press in place also leaves
            // nothing behind for the keys: moveByKey() round-trips p_gap (the
            // pointer's offset inside the handle) through the pointer
            // position, and for a handle between two step positions the
            // leftover float noise would decide which way the key rounds, by
            // the pixel that was pressed. p_gap is cleared whenever the
            // release in place finds a handle target (single, from or to)
            // and no redraw pending: that is the press's own offset
            // (changeLevel() writes p_gap for exactly these targets), or that
            // of a click already drawn during the hold, which no later step
            // needs (the next arrow key adds it and calc() takes it off
            // again). An interval press (both) writes p_gap_left and
            // p_gap_right instead, and calc() zeroes p_gap itself; both_one
            // (the target a track click leaves on a drag_interval slider,
            // which the shared value label's pointerDown(null) keeps) and a
            // click still waiting to be drawn keep the click's own offset,
            // which calc() needs. A click that was still waiting to be drawn
            // when the press arrived (#968) was drawn by pointerDown() before
            // the press took over, so no forced redraw is pending here
            // for it either, unless one of its callbacks threw.
            if (this.pointer_moved) {
                this.force_redraw = true;
            } else if (!this.force_redraw && (this.target === "single" || this.target === "from" || this.target === "to")) {
                this.coords.p_gap = 0;
            }

            if (is_old_ie) {
                $("*").prop("unselectable", false);
            }

            this.updateScene();

            // #974: a callback of that draw may have called destroy(), which
            // nulls the options and the container the lines below need.
            if (!this.options) {
                return;
            }

            this.restoreOriginalMinInterval();

            // callbacks call
            if ($.contains(this.$cache.cont[0], e.target) || this.dragging) {
                this.callOnFinish();
            }

            this.dragging = false;
            // #507: a press-and-release with no movement never reaches
            // pointerMove()'s own resolution -- clear it here so it can
            // never leak into the next, unrelated press (see the flag's
            // declaration in the constructor).
            this.coincident_pending = false;
        },

        /**
         * #973, #982, #988: whether the track has a width that is not the one last
         * measured (w_rs) or not the one last drawn (w_rs_old). A track with
         * no width has nothing to draw.
         *
         * @returns {boolean}
         */
        hasUndrawnWidth: function () {
            var width = this.$cache.rs.outerWidth(false);

            return !!width && (width !== this.coords.w_rs || width !== this.coords.w_rs_old);
        },

        /**
         * Mousedown or touchstart
         * only for handlers
         *
         * @param target {String|null}
         * @param e {Object} event object
         */
        pointerDown: function (target, e) {
            // #921: block covers the slider with a mask of its own width, but a
            // value label that sticks out past that mask (a long prefix or
            // postfix near an end of the track, no force_edges) still carries
            // this handler, so a blocked slider must drop the press here, as
            // key() does (#890). Read on every press, so update({block: ...})
            // takes effect at once. Returning before preventDefault() leaves
            // the press to the page, as it does for a press on the mask (touch
            // scrolling, text selection).
            if (this.options.block) {
                return;
            }

            e.preventDefault();
            var x = e.pageX || e.originalEvent.touches && e.originalEvent.touches[0].pageX;
            if (e.button === 2) {
                return;
            }

            // #968, #973: what is not drawn yet (up to 300 ms) is drawn before
            // the press takes over, as the timer would, and the press then
            // starts from the drawn state like any press:
            // - a click on the track, with the target and the pointer position
            //   that pointerClick() left. Drawn with the press's target, its
            //   value went through the step rounding a second time, or was
            //   undone by a press on the merged value label;
            // - a track whose width is not the one last measured (w_rs) and last
            //   drawn (w_rs_old): resized (this press would take its offset on
            //   the old width), measured by a draw that a prettify function
            //   ended with an error, or built, updated or redrawn while hidden
            //   (w_rs is 0 then, and the press had no offset).
            // Placed before the target is set and before setTempMinInterval()
            // below. The press is marked as held first (current_plugin too,
            // or pointerUp() ignores the release): a callback or a change
            // listener that calls update() or reset() meets a held press
            // (#969) and the release still fires onFinish; a drag started in
            // that corner does not work. Those methods and destroy() drop the
            // container, so a different (or null) container means the elements
            // this press went to are gone, and it ends here: the rebuilt
            // slider's own release handling (or #969's settling of a slider
            // with no handlers) takes over. So does a press that is no longer
            // held: a callback that itself sent a release has ended it.
            if (this.is_click || this.hasUndrawnWidth()) {
                var cont = this.$cache.cont;

                this.current_plugin = this.plugin_count;
                this.is_active = true;
                this.dragging = true;
                this.press_x = x;
                this.pointer_moved = false;
                this.press_is_touch = e.type === "touchstart";

                this.updateScene();

                if (this.$cache.cont !== cont || !this.is_active) {
                    return;
                }
            }

            if (target === "both") {
                this.setTempMinInterval();
            }

            if (!target) {
                target = this.target || "from";
            }

            this.current_plugin = this.plugin_count;
            this.target = target;
            // #507: an explicit press always overrides a keyboard default
            // that was only ever a guess (see pointerFocus()) and is now
            // moot -- drop any resolution still pending for it so a later,
            // unrelated key press never resolves against it.
            this.coincident_key_pending = false;

            // #507: with a double slider's from/to coincident, the hit
            // handle (target here) is whichever setTopHandler()/changeLevel()
            // last put on top, not necessarily the one the user means to
            // move -- defer committing to it until pointerMove() sees which
            // way the press actually goes. target stays the hit handle in
            // the meantime, so drawing code never sees a null target. Both
            // branches assign (never just the true side), so a press that
            // does NOT qualify -- including one interrupted before
            // pointerMove()/pointerUp() ever run again, e.g. a touchcancel or
            // a mouseup delivered outside the window -- can never leave a
            // stale true/x behind for the next, unrelated press to pick up.
            if (this.options.type !== "single" && (target === "from" || target === "to") && this.result.from === this.result.to) {
                this.coincident_pending = true;
                this.coincident_pending_x = x;
            } else {
                this.coincident_pending = false;
            }

            this.is_active = true;
            this.dragging = true;
            // #935: a new press starts "in place" again, whatever the last one did.
            this.press_x = x;
            this.pointer_moved = false;
            this.press_is_touch = e.type === "touchstart";

            this.coords.x_gap = this.$cache.rs.offset().left;
            this.coords.x_pointer = x - this.coords.x_gap;

            this.calcPointerPercent();
            this.changeLevel(target);

            if (is_old_ie) {
                $("*").prop("unselectable", true);
            }

            this.$cache.line.trigger("focus");

            this.updateScene();
        },

        /**
         * Mousedown or touchstart
         * for other slider elements, like diapason line
         *
         * @param target {String}
         * @param e {Object} event object
         */
        pointerClick: function (target, e) {
            // #921: see pointerDown(). The track, the bar and the shadow
            // handles sit under the mask, but a blocked slider drops the
            // press here as well, so no part of it starts a click.
            if (this.options.block) {
                return;
            }

            e.preventDefault();
            var x = e.pageX || e.originalEvent.touches && e.originalEvent.touches[0].pageX;
            if (e.button === 2) {
                return;
            }

            // #982: a click is calculated with the width last measured, so a
            // width that is not drawn yet (up to 300 ms) is drawn first, as
            // the timer would, and the click then behaves like any click. On a
            // slider built hidden, that draw after the click would drop it.
            // Placed before the target is set, because the draw uses the
            // target. It can run page code (a change listener, the callbacks
            // of an earlier click or key) that calls update(), reset() or
            // destroy(): the click then goes to the slider that stands after
            // it, which takes no click when it is destroyed, disabled or
            // blocked. The track's offset is read below, after that code.
            if (this.hasUndrawnWidth()) {
                this.updateScene();

                if (!this.options || this.options.disable || this.options.block) {
                    return;
                }
            }

            this.current_plugin = this.plugin_count;
            this.target = target;
            // #507: see the matching comment in pointerDown().
            this.coincident_key_pending = false;

            this.is_click = true;
            this.coords.x_gap = this.$cache.rs.offset().left;
            this.coords.x_pointer = +(x - this.coords.x_gap).toFixed();

            this.force_redraw = true;
            this.calc();

            this.$cache.line.trigger("focus");
        },

        /**
         * Keyborard controls for focused slider
         *
         * @param target {String}
         * @param e {Object} event object
         * @returns {boolean|undefined}
         */
        key: function (target, e) {
            if (this.current_plugin !== this.plugin_count || e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) {
                return;
            }

            // #890: the mask covers the track and the handles and, since #921,
            // pointerDown() and pointerClick() drop pointer presses while block
            // is on, but the track stays focusable and keeps this handler, so
            // a blocked slider must drop the key press here or the keyboard
            // still moves it.
            // Read on every press, so update({block: ...}) takes effect at
            // once. Returning before preventDefault() leaves the key to the
            // page, as a slider with keyboard: false does.
            if (this.options.block) {
                return;
            }

            switch (e.which) {
                case 83: // S
                case 65: // A
                case 40: // DOWN
                case 37: // LEFT
                    e.preventDefault();
                    this.moveByKey(false);
                    break;

                case 87: // W
                case 68: // D
                case 38: // UP
                case 39: // RIGHT
                    e.preventDefault();
                    this.moveByKey(true);
                    break;
            }

            return true;
        },

        /**
         * Move by key
         *
         * Steps the currently keyboard-active handle by exactly one step,
         * working in real percent (the same space p_from_real/p_to_real/
         * p_single_real and coords.p_step already live in) and only
         * converting to a fake-percent pointer position at the very end.
         * This keeps every press an exact one-step move regardless of
         * p_handle or any p_gap left over from a previous mouse drag.
         *
         * #893: each press starts from gridPercentOf(), the point on the
         * step grid that reports the handle's current value, not from the
         * handle's own position, which can sit half a step away from that
         * point when min is not a whole number of steps (see there).
         *
         * The drag_interval target "both_one" (line click) moves the whole
         * interval by one step the same way: the target real position is
         * the interval's midpoint shifted by one step, converted back
         * through calc()'s own "both_one" math so calc() itself needs no
         * change for the mouse path. "both" (bar drag) is handled
         * separately by moveIntervalByKey() -- see there for why.
         *
         * @param right {boolean} direction to move
         */
        moveByKey: function (right) {
            // #988: a key is calculated with the width last measured, so a
            // width that is not drawn yet is drawn first, as in pointerClick().
            // Page code in that draw can call destroy() or update(), and a
            // destroyed, disabled or blocked slider takes no key.
            if (this.hasUndrawnWidth()) {
                this.updateScene();

                if (!this.options || this.options.disable || this.options.block) {
                    return;
                }
            }

            var p_real, p_fake, p_from, p_to,
                step = right ? this.coords.p_step : -this.coords.p_step;

            if (this.target === "both") {
                this.moveIntervalByKey(step);
                return;
            }

            // #507: resolve pointerFocus()'s default-armed target ("from")
            // for as long as the pair it landed on stays coincident, in case
            // it defaulted onto a handle buried under that pair -- stepping
            // it toward the other one would otherwise hit the same calc()
            // crossing guard the mouse path does, and the key press would
            // silently do nothing. Re-resolved on EVERY press while pending,
            // not just the first: a press whose direction is itself blocked
            // (e.g. increasing "to" from an already-maxed 100/100) leaves
            // the pair coincident, and a one-shot switch that committed to
            // "to" there and cleared the flag would then strand the pair --
            // the opposite-direction press that follows needs the SAME
            // re-resolution to reach "from" instead. Only committed to the
            // OTHER handle, same as the mouse path, mirroring
            // chooseHandle()'s own from_fixed/to_fixed ternary so a fixed
            // handle is never the one picked; when the direction's own
            // handle is fixed, this.target is left as it already is (calc()'s
            // own from_fixed/to_fixed guard turns that press into a no-op,
            // same as it would for a fixed handle hit directly). The switch
            // toggles .type_last directly rather than through changeLevel():
            // that would add state_hover (which only pointerUp() removes) and,
            // with no pointer position yet, set a p_gap that clamps this very
            // press to 0, killing the step.
            if (this.coincident_key_pending && this.result.from === this.result.to) {
                if (right && !this.options.to_fixed) {
                    this.target = "to";
                    this.$cache.s_to.addClass("type_last");
                    this.$cache.s_from.removeClass("type_last");
                } else if (!right && !this.options.from_fixed) {
                    this.target = "from";
                    this.$cache.s_from.addClass("type_last");
                    this.$cache.s_to.removeClass("type_last");
                }
            }

            switch (this.target) {
                case "single":
                    p_real = this.gridPercentOf(this.result.from, this.coords.p_single_real, right) + step;
                    p_fake = this.convertToFakePercent(p_real) + this.coords.p_gap;
                    break;

                case "to":
                    p_real = this.gridPercentOf(this.result.to, this.coords.p_to_real, right) + step;
                    p_fake = this.convertToFakePercent(p_real) + this.coords.p_gap;
                    break;

                case "from":
                    p_real = this.gridPercentOf(this.result.from, this.coords.p_from_real, right) + step;
                    p_fake = this.convertToFakePercent(p_real) + this.coords.p_gap;
                    break;

                case "both_one":
                    // calc()'s "both_one" case centers the interval on the
                    // pointer's real percent. Move that midpoint by one
                    // step and keep the click-time coords.p_gap (p_handle /
                    // 2) so the interval width is unaffected. #893: the
                    // midpoint is taken between the grid points that report
                    // from and to, for the same reason as the cases above.
                    p_from = this.gridPercentOf(this.result.from, this.result.from_percent, right);
                    p_to = this.gridPercentOf(this.result.to, this.result.to_percent, right);
                    p_real = p_from + ((p_to - p_from) / 2) + step;
                    p_fake = this.convertToFakePercent(p_real) + this.coords.p_gap;
                    break;
            }

            if (typeof p_fake === "number") {
                this.coords.x_pointer = this.toFixed(this.coords.w_rs / 100 * p_fake);

                this.is_key = true;
                this.calc();

                // #507: only clear once a press has actually moved the pair
                // apart -- checked here, after calc() has run, rather than
                // before it, so a press that resolves to a handle whose step
                // is itself clamped right back to the same coincident value
                // (e.g. increasing "to" from an already-maxed 100/100) keeps
                // the flag armed for the next, opposite-direction press to
                // resolve instead of stranding the pair.
                if (this.coincident_key_pending && this.result.from !== this.result.to) {
                    this.coincident_key_pending = false;
                }
            }
        },

        /**
         * #893: the point on the step grid (a multiple of coords.p_step, at
         * most 100) that reports `value`, which is where a key press starts
         * from.
         *
         * convertToValue() rounds to the step's decimals, so when min is not
         * a whole number of steps (min 0.5, step 1) a value can sit half a
         * step away from the grid point that reports it: the point at 60 %
         * stands for 6.5 and reports 7, while 7 itself sits at 65 %. A press
         * that added its step to 65 % had calcWithStep() snap 75 % up to
         * 80 %, which reports 9, so 8 was skipped; from 9 (85 %) a left
         * press snapped 75 % back to 80 % and moved nothing. From 60 % the
         * press lands on 70 %, which reports 8.
         *
         * Only the point p_real rounds to and its two neighbours are tried:
         * a value is never more than half a step from a point that reports
         * it. Two neighbouring points can report the same value (float noise
         * decides which way an exact half rounds), and then the one further
         * in the direction of the press is taken, so that one step from it
         * reaches the next different value.
         *
         * p_real comes back unchanged in three cases, where a press goes
         * exactly where it went before:
         * - the handle does not stand at its value's own position
         *   (convertToPercent(value)): a limit or an interval clamped it
         *   there, and there is no point to start from (since #958 a value
         *   a step position reports survives the trip to its position and
         *   back, a negative min with a fractional step included);
         * - no point reports `value`: a start value off the scale, or a
         *   max that no point up to 100 reports (max off the step scale,
         *   or float noise putting the last point a hair off max's own
         *   position; a last point past 100 is skipped). The points are
         *   asked without the #938 return (`no_max`). On a slider that
         *   did not report max there, a last point that is max's own
         *   position answers what it reported before #938, the value
         *   before max, so a press from that value still starts from that
         *   point ({min: -0.15, max: 4.15, step: 0.1}: the left arrow from
         *   4.1 gives 4); on such a slider max itself is reported by no
         *   point, and a press from max starts from its own position;
         * - p_real is within a quarter step of the only point that reports
         *   `value`, so one step from it rounds to the same next point.
         *   That is every press on a scale whose values sit on the grid
         *   (min a whole number of steps, step_from_min, values mode). A
         *   value half a step from its point (the case above) is not
         *   covered: float noise there decides which way the next half-way
         *   point rounds, so the press starts from the point itself.
         *
         * @param value {Number} the value the handle reports
         * @param p_real {Number} the handle's position in real percent
         * @param right {boolean} the direction of the press
         * @returns {Number} the real percent the press starts from
         */
        gridPercentOf: function (value, p_real, right) {
            var p_step = this.coords.p_step,
                m0, j, m, p,
                found = null,
                count = 0;

            // A zero range has no grid (its press adds a zero step anyway),
            // and a handle away from its value's position keeps its own.
            if (!(p_step > 0) || this.convertToPercent(value) !== p_real) {
                return p_real;
            }

            m0 = Math.round(p_real / p_step);

            // Tried in the direction of the press, so the last match is the
            // one furthest along it. A point past 100 is skipped: it reaches
            // 100 only through calcWithStep()'s clamp. With max off the step
            // scale and float noise putting it a hair past 100 (min 0, max
            // 28.5, step 1: 100.00000000000001 %), two such points would
            // both report max, and the left arrow from max would start from
            // exactly 100 instead of max's own position and land on 27, not
            // 28. A max that no point up to 100 reports keeps its old path.
            for (j = -1; j <= 1; j++) {
                m = right ? m0 + j : m0 - j;

                if (m < 0 || m * p_step > 100) {
                    continue;
                }

                p = this.calcWithStep(m * p_step);

                if (this.convertToValue(p, false, true) === value) {
                    found = p;
                    count++;
                }
            }

            if (found === null || (count === 1 && Math.abs(p_real - found) < p_step / 4)) {
                return p_real;
            }

            return found;
        },

        /**
         * Move the whole drag_interval "both" (bar drag) interval by one
         * step, keeping its width.
         *
         * calc()'s "both" case derives p_from_real/p_to_real from a single
         * synthesized pointer position offset by p_gap_left/p_gap_right
         * captured at drag start, then clamps each side independently
         * through checkDiapason -- so no single pointer position can be
         * relied on to land both handles on their exact one-step target
         * once an edge clamp is involved. A live mouse drag never shows
         * that because pointerDown pins min_interval to the pre-drag width
         * for the whole gesture (setTempMinInterval()), so calc()'s own
         * checkMinInterval keeps re-widening the gap back open on every
         * pointer-move tick of that same drag; a single keyboard step has no
         * equivalent pinned window to fall back on. This computes
         * and clamps p_from_real/p_to_real directly instead -- a
         * width-preserving shift like the one in calc()'s "both_one" case,
         * but only back from the upper bound of to and the lower bound of
         * from (from_max and to_min still clamp their own handle, unlike
         * there, #963) -- then feeds them straight into calc()'s shared
         * post-switch rendering by bypassing its target-driven derivation
         * for this one call. calc() itself is not touched, so the mouse
         * path is unaffected.
         *
         * @param step {Number} signed real-percent step (+coords.p_step to
         *   move right, -coords.p_step to move left)
         */
        moveIntervalByKey: function (step) {
            if (this.options.from_fixed || this.options.to_fixed) {
                // #891: a fixed handle keeps the whole interval where it is,
                // as calc()'s "both" case does for a bar drag, but the press
                // is still an interaction that ends: flag it so the next
                // drawHandles() fires onFinish for it. Nothing moved, so
                // calc() is not needed, and drawHandles() fires no onChange
                // and no change/input event for an unchanged value.
                this.is_key = true;
                return;
            }

            var from_bound_min = this.convertToPercent(typeof this.options.from_min === "number" ? this.options.from_min : this.options.min),
                from_bound_max = this.convertToPercent(typeof this.options.from_max === "number" ? this.options.from_max : this.options.max),
                to_bound_min = this.convertToPercent(typeof this.options.to_min === "number" ? this.options.to_min : this.options.min),
                to_bound_max = this.convertToPercent(typeof this.options.to_max === "number" ? this.options.to_max : this.options.max),
                new_from = this.coords.p_from_real + step,
                new_to = this.coords.p_to_real + step,
                overflow, shortfall,
                target = this.target;

            if (new_to > to_bound_max) {
                overflow = new_to - to_bound_max;
                new_to -= overflow;
                new_from -= overflow;
            }

            if (new_from < from_bound_min) {
                shortfall = from_bound_min - new_from;
                new_from += shortfall;
                new_to += shortfall;
            }

            new_from = this.checkDiapason(new_from, this.options.from_min, this.options.from_max);
            new_to = this.checkDiapason(new_to, this.options.to_min, this.options.to_max);

            this.coords.p_from_real = new_from;
            this.coords.p_from_fake = this.convertToFakePercent(new_from);
            this.coords.p_to_real = new_to;
            this.coords.p_to_fake = this.convertToFakePercent(new_to);

            // Keep calc()'s "both" branch (the mouse path) from re-deriving
            // from/to from the pointer and overwriting the values just set;
            // its switch matches none of the other targets, so it falls
            // through to the shared post-switch rendering untouched.
            this.target = null;
            this.is_key = true;
            this.calc();
            this.target = target;
        },

        /**
         * Set visibility and content
         * of Min and Max labels
         * and mirror the undecorated text onto result.min_pretty/max_pretty
         */
        setMinMax: function () {
            if (!this.options) {
                return;
            }

            var min = (this.options.min === Infinity || this.options.min === -Infinity) ? 0 : this.options.min,
                max = (this.options.max === Infinity || this.options.max === -Infinity) ? 0 : this.options.max,
                min_pretty, max_pretty;

            if (this.options.values.length) {
                min_pretty = this.options.p_values[this.options.min];
                max_pretty = this.options.p_values[this.options.max];
            } else {
                min_pretty = this._prettifyMinMax(min);
                max_pretty = this._prettifyMinMax(max);
            }

            // result carries the prettified entry regardless of hide_min_max, so
            // callback consumers always get current data; decorate() (prefix/
            // postfix), the DOM writes and the width measurement below are
            // display-only, so they stay below the hide_min_max check (and
            // labels.w_min/w_max stay 0 for hidden labels, as before) while the
            // result writes sit above it (#852)
            this.result.min = min;
            this.result.max = max;
            this.result.min_pretty = min_pretty;
            this.result.max_pretty = max_pretty;

            if (this.options.hide_min_max) {
                this.$cache.min[0].style.display = "none";
                this.$cache.max[0].style.display = "none";
                return;
            }

            if (this.options.values.length) {
                this.$cache.min.html(this.decorate(min_pretty));
                this.$cache.max.html(this.decorate(max_pretty));
            } else {
                this.$cache.min.html(this.decorate(min_pretty, min));
                this.$cache.max.html(this.decorate(max_pretty, max));
            }

            this.labels.w_min = this.$cache.min.outerWidth(false);
            this.labels.w_max = this.$cache.max.outerWidth(false);
        },

        /**
         * Then dragging interval, prevent interval collapsing
         * using min_interval option
         */
        setTempMinInterval: function () {
            var interval = this.result.to - this.result.from;

            if (this.old_min_interval === null) {
                this.old_min_interval = this.options.min_interval;
            }

            this.options.min_interval = interval;
        },

        /**
         * Restore min_interval option to original
         */
        restoreOriginalMinInterval: function () {
            if (this.old_min_interval !== null) {
                this.options.min_interval = this.old_min_interval;
                this.old_min_interval = null;
            }
        },



        // =============================================================================================================
        // Calculations

        /**
         * All calculations and measures start here
         *
         * @param update {boolean=}
         */
        calc: function (update) {
            if (!this.options) {
                return;
            }

            this.calc_count++;

            if (this.calc_count === 10 || update) {
                this.calc_count = 0;
                this.coords.w_rs = this.$cache.rs.outerWidth(false);

                this.calcHandlePercent();
            }

            // #888, #897: without a width (a slider built inside a hidden
            // container, on jQuery 3.3 and later) there is nothing to draw,
            // but the pair is settled all the same: the "base" pass (build,
            // update(), reset()) works in real percents, which need no width,
            // and writes the result the callbacks and the input read. Only
            // the geometry below (fake percents, bar, labels) waits for a
            // width; "base_geometry" leaves exactly that pending, so the
            // next calc() with a width draws the real percents settled here
            // without settling them again (a second settling can move a
            // percent that started off the step scale, which a slider that
            // was never hidden would not do). That is the first draw of a
            // slider built hidden, at any width, and the redraw of a slider
            // shown again at the width it was drawn at; a slider drawn
            // before and shown at a new width settles again in drawHandles(),
            // as any resize does. A pointer target needs a width to mean
            // anything, so it waits too.
            if (!this.coords.w_rs) {
                if (this.target === "base") {
                    this.calcBaseReal();
                    this.calcResult();
                    this.target = "base_geometry";
                }

                return;
            }

            this.calcPointerPercent();
            var handle_x = this.getHandleX();


            if (this.target === "both") {
                this.coords.p_gap = 0;
                handle_x = this.getHandleX();
            }

            if (this.target === "click") {
                this.coords.p_gap = this.coords.p_handle / 2;
                handle_x = this.getHandleX();

                if (this.options.drag_interval) {
                    this.target = "both_one";
                } else {
                    this.target = this.chooseHandle(handle_x);
                }
            }

            switch (this.target) {
                case "base":
                    this.calcBaseReal();

                    this.coords.p_single_fake = this.convertToFakePercent(this.coords.p_single_real);
                    this.coords.p_from_fake = this.convertToFakePercent(this.coords.p_from_real);
                    this.coords.p_to_fake = this.convertToFakePercent(this.coords.p_to_real);

                    this.target = null;

                    break;

                case "base_geometry":
                    // #888: the pair was settled without a width (see the top
                    // of calc()); only its geometry is left to compute.
                    // calcResult() below writes the same values again.
                    this.coords.p_single_fake = this.convertToFakePercent(this.coords.p_single_real);
                    this.coords.p_from_fake = this.convertToFakePercent(this.coords.p_from_real);
                    this.coords.p_to_fake = this.convertToFakePercent(this.coords.p_to_real);

                    this.target = null;

                    break;

                case "single":
                    if (this.options.from_fixed) {
                        break;
                    }

                    this.coords.p_single_real = this.convertToRealPercent(handle_x);
                    this.coords.p_single_real = this.calcWithStep(this.coords.p_single_real);
                    this.coords.p_single_real = this.checkDiapason(this.coords.p_single_real, this.options.from_min, this.options.from_max);

                    this.coords.p_single_fake = this.convertToFakePercent(this.coords.p_single_real);

                    break;

                case "from":
                    if (this.options.from_fixed) {
                        break;
                    }

                    this.coords.p_from_real = this.convertToRealPercent(handle_x);
                    this.coords.p_from_real = this.calcWithStep(this.coords.p_from_real);

                    // #302 scope: push only applies to a genuine drag. A click on
                    // the line resolves to this same "from"/"to" case (target
                    // "click" -> chooseHandle(), calc()'s own pre-switch step) with
                    // is_click already set by pointerClick() before calc() runs --
                    // without the !this.is_click guard, a click landing inside a
                    // min_interval-wide gap would push the far handle even though
                    // the option (and its docs) describe drag-only behavior.
                    if (this.options.drag_over_limit && !this.is_key && !this.is_click) {
                        // #302 fix: clamp the dragged handle to its own diapason
                        // BEFORE computing the push target. Pushing from the raw,
                        // unclamped pointer position would push "to" further than
                        // "from" can actually travel, leaving a stale gap once
                        // "from" gets clamped back afterward (and, compounded with
                        // max_interval, could pull "from" back out past its own
                        // from_max/from_min).
                        this.coords.p_from_real = this.checkDiapason(this.coords.p_from_real, this.options.from_min, this.options.from_max);

                        var from_pushed = this.pushHandle(this.coords.p_from_real, this.coords.p_to_real, this.options.to_min, this.options.to_max, this.options.to_fixed, "from");

                        this.coords.p_from_real = from_pushed.current;
                        this.coords.p_to_real = from_pushed.next;

                        this.coords.p_from_real = this.checkDiapason(this.coords.p_from_real, this.options.from_min, this.options.from_max);
                        this.coords.p_from_real = this.checkMaxInterval(this.coords.p_from_real, this.coords.p_to_real, "from");

                        this.coords.p_to_fake = this.convertToFakePercent(this.coords.p_to_real);
                    } else {
                        if (this.coords.p_from_real > this.coords.p_to_real) {
                            this.coords.p_from_real = this.coords.p_to_real;
                        }
                        this.coords.p_from_real = this.checkDiapason(this.coords.p_from_real, this.options.from_min, this.options.from_max);
                        this.coords.p_from_real = this.checkMinInterval(this.coords.p_from_real, this.coords.p_to_real, "from");
                        this.coords.p_from_real = this.checkMaxInterval(this.coords.p_from_real, this.coords.p_to_real, "from");
                    }

                    this.coords.p_from_fake = this.convertToFakePercent(this.coords.p_from_real);

                    break;

                case "to":
                    if (this.options.to_fixed) {
                        break;
                    }

                    this.coords.p_to_real = this.convertToRealPercent(handle_x);
                    this.coords.p_to_real = this.calcWithStep(this.coords.p_to_real);

                    if (this.options.drag_over_limit && !this.is_key && !this.is_click) {
                        // #302 fix: mirror of the "from" case above -- clamp the
                        // dragged "to" handle to its own diapason before the push
                        // target is computed from it.
                        this.coords.p_to_real = this.checkDiapason(this.coords.p_to_real, this.options.to_min, this.options.to_max);

                        var to_pushed = this.pushHandle(this.coords.p_to_real, this.coords.p_from_real, this.options.from_min, this.options.from_max, this.options.from_fixed, "to");

                        this.coords.p_to_real = to_pushed.current;
                        this.coords.p_from_real = to_pushed.next;

                        this.coords.p_to_real = this.checkDiapason(this.coords.p_to_real, this.options.to_min, this.options.to_max);
                        this.coords.p_to_real = this.checkMaxInterval(this.coords.p_to_real, this.coords.p_from_real, "to");

                        this.coords.p_from_fake = this.convertToFakePercent(this.coords.p_from_real);
                    } else {
                        if (this.coords.p_to_real < this.coords.p_from_real) {
                            this.coords.p_to_real = this.coords.p_from_real;
                        }
                        this.coords.p_to_real = this.checkDiapason(this.coords.p_to_real, this.options.to_min, this.options.to_max);
                        this.coords.p_to_real = this.checkMinInterval(this.coords.p_to_real, this.coords.p_from_real, "to");
                        this.coords.p_to_real = this.checkMaxInterval(this.coords.p_to_real, this.coords.p_from_real, "to");
                    }

                    this.coords.p_to_fake = this.convertToFakePercent(this.coords.p_to_real);

                    break;

                case "both":
                    if (this.options.from_fixed || this.options.to_fixed) {
                        break;
                    }

                    handle_x = this.toFixed(handle_x + (this.coords.p_handle * 0.001));

                    // #319: both candidates must be resolved BEFORE either
                    // checkMinInterval call. Resolving "from" (including its
                    // checkMinInterval) all the way before "to" was ever
                    // recomputed meant "from" got checked against the
                    // PREVIOUS tick's this.coords.p_to_real -- stale by one
                    // pointer-move tick (several calc() calls can land per
                    // animation frame) -- instead of this tick's fresh "to"
                    // candidate, causing a spurious clamp (and a doubled
                    // onChange) on every step boundary while dragging right.
                    //
                    // p_gap_left/p_gap_right (captured in changeLevel's
                    // "both" case) are REAL-percent offsets of the pointer
                    // from from/to at drag start, so subtracting p_gap_left
                    // from convertToRealPercent(handle_x) here stays in one
                    // consistent percent space throughout; "to" is derived
                    // from that snapped "from" (see the #867 note below), not
                    // from the pointer.
                    //
                    // #867: only "from" is snapped to the step grid; "to" is
                    // derived from the snapped "from" plus the exact width
                    // captured at drag start (p_gap_left + p_gap_right),
                    // instead of being step-snapped independently. Snapping
                    // both ends independently rounds each to its OWN nearest
                    // step, which drifts in and out of sync as the pointer
                    // moves whenever the width isn't a whole number of
                    // steps -- the reported width alternated between two
                    // neighboring values instead of staying pinned. Known
                    // trade-off: "to" now sits off the step grid whenever
                    // the width itself does (e.g. 807, 812 for a 502-wide
                    // interval on a step-5 grid).
                    var p_from_real = this.convertToRealPercent(handle_x) - this.coords.p_gap_left;
                    p_from_real = this.calcWithStep(p_from_real);
                    var p_to_real = this.toFixed(p_from_real + this.coords.p_gap_left + this.coords.p_gap_right);
                    p_from_real = this.checkDiapason(p_from_real, this.options.from_min, this.options.from_max);
                    p_to_real = this.checkDiapason(p_to_real, this.options.to_min, this.options.to_max);

                    // checkMinInterval can push a handle past its OWN
                    // diapason to hold the pinned gap open (e.g. dragging
                    // left past from_min: from is held by its clamp while
                    // to's candidate keeps falling, so checkMinInterval(
                    // "from") restores the pinned width by pulling from
                    // below from_min) -- each handle's value must be
                    // re-clamped to its own diapason right after its
                    // checkMinInterval call, before the other handle's check
                    // reads it, or the pushed-past-the-floor/ceiling value
                    // gets treated as valid and never corrected.
                    p_from_real = this.checkMinInterval(p_from_real, p_to_real, "from");
                    p_from_real = this.checkDiapason(p_from_real, this.options.from_min, this.options.from_max);
                    this.coords.p_from_real = p_from_real;

                    p_to_real = this.checkMinInterval(p_to_real, this.coords.p_from_real, "to");
                    p_to_real = this.checkDiapason(p_to_real, this.options.to_min, this.options.to_max);
                    this.coords.p_to_real = p_to_real;

                    this.coords.p_from_fake = this.convertToFakePercent(this.coords.p_from_real);
                    this.coords.p_to_fake = this.convertToFakePercent(this.coords.p_to_real);

                    break;

                case "both_one":
                    if (this.options.from_fixed || this.options.to_fixed) {
                        break;
                    }

                    // #963: a to_max above max can put to past the track.
                    var real_x = this.convertToRealPercent(handle_x),
                        from = this.result.from_percent,
                        to = Math.min(this.result.to_percent, 100),
                        full = to - from,
                        half = full / 2,
                        new_from = real_x - half,
                        new_to = real_x + half,
                        limit_shift, from_can_drop, to_can_rise;

                    if (new_from < 0) {
                        new_from = 0;
                        new_to = new_from + full;
                    }

                    if (new_to > 100) {
                        new_to = 100;
                        new_from = new_to - full;
                    }

                    new_from = this.calcWithStep(new_from);
                    new_to = this.calcWithStep(new_to);

                    // #963: a limit stops the interval as a whole. Holding
                    // each handle on its own would leave a pair of another
                    // width in result, and the next calc() starts from it.
                    // The shift comes after the rounding: rounding a pair
                    // that stands on a limit between two steps would change
                    // its width in the same way. A pair that a limit stops
                    // also gets its full width back first: halfway between
                    // two steps the handles can round to different sides.
                    limit_shift = this.getLimitShift(new_from, new_to);
                    if (limit_shift) {
                        new_to = new_from + full;
                        limit_shift = this.getLimitShift(new_from, new_to);
                    }
                    new_from = this.checkDiapason(new_from + limit_shift, this.options.from_min, this.options.from_max);
                    new_to = this.checkDiapason(new_to + limit_shift, this.options.to_min, this.options.to_max);

                    // #963: from can still be above to: checkDiapason() rounds
                    // to a value, and a to_max below min holds to at the
                    // start of the track. from then comes down to to, or,
                    // where from_min forbids it, to comes up to from, and
                    // neither leaves the track. Where to_max forbids that as
                    // well, the limits contradict each other and there is no
                    // order to restore.
                    if (new_from > new_to) {
                        from_can_drop = !(typeof this.options.from_min === "number" && new_to < this.convertToPercent(this.options.from_min));
                        to_can_rise = !(typeof this.options.to_max === "number" && new_from > this.convertToPercent(this.options.to_max));

                        if (from_can_drop) {
                            new_from = Math.max(new_to, 0);
                        } else if (to_can_rise) {
                            new_to = Math.min(new_from, 100);
                        }
                    }

                    this.coords.p_from_real = new_from;
                    this.coords.p_from_fake = this.convertToFakePercent(new_from);
                    this.coords.p_to_real = new_to;
                    this.coords.p_to_fake = this.convertToFakePercent(new_to);

                    break;
            }

            if (this.options.type === "single") {
                this.coords.p_bar_x = (this.coords.p_handle / 2);
                this.coords.p_bar_w = this.coords.p_single_fake;
            } else {
                this.coords.p_bar_x = this.toFixed(this.coords.p_from_fake + (this.coords.p_handle / 2));
                this.coords.p_bar_w = this.toFixed(this.coords.p_to_fake - this.coords.p_from_fake);
            }

            this.calcResult();

            this.calcMinMax();
            this.calcLabels();
        },


        /**
         * #963: how far the whole interval has to move so that both handles
         * are inside from_min/from_max and to_min/to_max. The lower limits
         * come last, so they win when no single move meets them all.
         *
         * A to_min above max, which update() can leave behind, holds to at
         * the end of the track. It must not take from there as well.
         *
         * The gaps are compared with < and >, not Math.min()/Math.max(): a
         * limit that is NaN must limit nothing, as in checkDiapason().
         *
         * @param p_from {Number} the from handle's place in real percent
         * @param p_to {Number} the to handle's place in real percent
         * @returns {Number} signed real percent, 0 when no limit is passed
         */
        getLimitShift: function (p_from, p_to) {
            var o = this.options,
                shift = 0,
                gap;

            if (typeof o.from_max === "number") {
                gap = this.convertToPercent(o.from_max) - p_from;
                if (gap < shift) {
                    shift = gap;
                }
            }

            if (typeof o.to_max === "number") {
                gap = this.convertToPercent(o.to_max) - p_to;
                if (gap < shift) {
                    shift = gap;
                }
            }

            if (typeof o.from_min === "number") {
                gap = this.convertToPercent(o.from_min) - p_from;
                if (gap > shift) {
                    shift = gap;
                }
            }

            if (typeof o.to_min === "number") {
                gap = Math.min(this.convertToPercent(o.to_min), 100) - p_to;
                if (gap > shift) {
                    shift = gap;
                }
            }

            return shift;
        },

        /**
         * The "base" pass's positions in real percent (0-100 over the value
         * range): result.from and result.to converted, then held inside
         * from_min/from_max and to_min/to_max. Needs no width, so it also runs
         * for a slider that has not been drawn yet (#888, #897).
         */
        calcBaseReal: function () {
            var w, f = 0, t = 0;

            // #950: a non-finite min or max has no track to lay handles on;
            // keep every position at the start and compute no NaN.
            if (this.options.min === Infinity || this.options.min === -Infinity ||
                    this.options.max === Infinity || this.options.max === -Infinity) {
                this.coords.p_single_real = 0;
                this.coords.p_from_real = 0;
                this.coords.p_to_real = 0;
                return;
            }

            w = (this.options.max - this.options.min) / 100;

            // #896: a zero value range has one position, 0 %, and w is
            // 0 there, so the division is skipped (the same check as
            // calcWithStep()).
            if (this.options.min !== this.options.max) {
                f = (this.result.from - this.options.min) / w;
                t = (this.result.to - this.options.min) / w;
            }

            this.coords.p_single_real = this.toFixed(f);
            this.coords.p_from_real = this.toFixed(f);
            this.coords.p_to_real = this.toFixed(t);

            this.coords.p_single_real = this.checkDiapason(this.coords.p_single_real, this.options.from_min, this.options.from_max);
            this.coords.p_from_real = this.checkDiapason(this.coords.p_from_real, this.options.from_min, this.options.from_max);
            this.coords.p_to_real = this.checkDiapason(this.coords.p_to_real, this.options.to_min, this.options.to_max);
        },

        /**
         * Writes the handles' real percents into result: from/to, their
         * percents, their formatted text and, in values mode, their entries.
         * The one place calc() writes result, with or without a width, so a
         * slider not drawn yet reports what a drawn one does (#888, #897).
         */
        calcResult: function () {
            // #950: a non-finite min or max is invalid input. Leave the pair
            // on 0 so result and the input never hold NaN (the slider binds
            // no handler, see bindEvents()).
            if (this.options.min === Infinity || this.options.min === -Infinity ||
                    this.options.max === Infinity || this.options.max === -Infinity) {
                this.result.from = 0;
                this.result.to = 0;
                this.result.from_percent = 0;
                this.result.to_percent = 0;
                this.result.from_pretty = this._prettify(0);
                this.result.to_pretty = this._prettify(0);
                this.result.from_value = null;
                this.result.to_value = null;
                return;
            }

            if (this.options.type === "single") {
                this.result.from_percent = this.coords.p_single_real;
                this.result.from = this.convertToValue(this.coords.p_single_real);

                // #909: a single slider's "to" never moves (only "from"
                // does), but its callback data carries to_percent, to_pretty
                // and to_value all the same. calc() once wrote none of the
                // three for the single type while updateTo() wrote them, so
                // the payload changed shape at the first update() or
                // reset(). They are written here for every type, so the
                // shape and values are the same from the first callback on;
                // since #888/#897 this is their only writer.
                this.result.to_percent = this.convertToPercent(this.result.to);

                if (this.options.values.length) {
                    // #661: values mode reads the entry's prettified text from
                    // options.p_values (validate() ran prettify once per entry
                    // with the real value); calling _prettify(this.result.from)
                    // here would hand the user's prettify function the index
                    // instead of the value.
                    this.result.from_pretty = this.options.p_values[this.result.from];
                    this.result.from_value = this.options.values[this.result.from];
                    this.result.to_pretty = this.options.p_values[this.result.to];
                    this.result.to_value = this.options.values[this.result.to];
                } else {
                    this.result.from_pretty = this._prettify(this.result.from);
                    this.result.to_pretty = this._prettify(this.result.to);

                    // #883: without values both entries are null, also when
                    // update() has just switched values mode off (an entry
                    // left from before would otherwise stay).
                    this.result.from_value = null;
                    this.result.to_value = null;
                }
            } else {
                this.result.from_percent = this.coords.p_from_real;
                this.result.from = this.convertToValue(this.coords.p_from_real);
                this.result.to_percent = this.coords.p_to_real;
                this.result.to = this.convertToValue(this.coords.p_to_real);

                if (this.options.values.length) {
                    // #661: values mode -- see the single branch's comment above.
                    this.result.from_pretty = this.options.p_values[this.result.from];
                    this.result.from_value = this.options.values[this.result.from];
                    this.result.to_pretty = this.options.p_values[this.result.to];
                    this.result.to_value = this.options.values[this.result.to];
                } else {
                    this.result.from_pretty = this._prettify(this.result.from);
                    this.result.to_pretty = this._prettify(this.result.to);

                    // #883: see the single type above.
                    this.result.from_value = null;
                    this.result.to_value = null;
                }
            }
        },

        /**
         * calculates pointer X in percent
         */
        calcPointerPercent: function () {
            if (!this.coords.w_rs) {
                this.coords.p_pointer = 0;
                return;
            }

            if (this.coords.x_pointer < 0 || isNaN(this.coords.x_pointer)  ) {
                this.coords.x_pointer = 0;
            } else if (this.coords.x_pointer > this.coords.w_rs) {
                this.coords.x_pointer = this.coords.w_rs;
            }

            this.coords.p_pointer = this.toFixed(this.coords.x_pointer / this.coords.w_rs * 100);
        },

        convertToRealPercent: function (fake) {
            var full = 100 - this.coords.p_handle;
            return fake / full * 100;
        },

        convertToFakePercent: function (real) {
            var full = 100 - this.coords.p_handle;
            return real / 100 * full;
        },

        getHandleX: function () {
            var max = 100 - this.coords.p_handle,
                x = this.toFixed(this.coords.p_pointer - this.coords.p_gap);

            if (x < 0) {
                x = 0;
            } else if (x > max) {
                x = max;
            }

            return x;
        },

        calcHandlePercent: function () {
            if (this.options.type === "single") {
                this.coords.w_handle = this.$cache.s_single.outerWidth(false);
            } else {
                this.coords.w_handle = this.$cache.s_from.outerWidth(false);
            }

            this.coords.p_handle = this.toFixed(this.coords.w_handle / this.coords.w_rs * 100);
        },

        /**
         * Find closest handle to pointer click
         *
         * #910: the click comes in as getHandleX() gives it, the position of a handle's
         * left edge on the scale that edge travels (0 to 100 - p_handle, the fake percent
         * space), while the point halfway between the handles is on the full track (0 to 100,
         * the real percent space). Compared as they came, the click read lower than it is and
         * a click just past the halfway point moved the handle farther from it, so the click
         * is converted to the real space first. A click exactly halfway moves "to".
         *
         * @param handle_x {Number} the click, in fake percent
         * @returns {String}
         */
        chooseHandle: function (handle_x) {
            if (this.options.type === "single") {
                return "single";
            } else {
                var real_x = this.convertToRealPercent(handle_x),
                    m_point = this.coords.p_from_real + ((this.coords.p_to_real - this.coords.p_from_real) / 2);
                if (real_x >= m_point) {
                    return this.options.to_fixed ? "from" : "to";
                } else {
                    return this.options.from_fixed ? "to" : "from";
                }
            }
        },

        /**
         * Measure Min and Max labels width in percent
         */
        calcMinMax: function () {
            if (!this.coords.w_rs) {
                return;
            }

            this.labels.p_min = this.labels.w_min / this.coords.w_rs * 100;
            this.labels.p_max = this.labels.w_max / this.coords.w_rs * 100;
        },

        /**
         * Measure labels width and X in percent
         */
        calcLabels: function () {
            if (!this.coords.w_rs || this.options.hide_from_to) {
                return;
            }

            if (this.options.type === "single") {

                this.labels.w_single = this.$cache.single.outerWidth(false);
                this.labels.p_single_fake = this.labels.w_single / this.coords.w_rs * 100;
                this.labels.p_single_left = this.coords.p_single_fake + (this.coords.p_handle / 2) - (this.labels.p_single_fake / 2);
                this.labels.p_single_left = this.checkEdges(this.labels.p_single_left, this.labels.p_single_fake);

            } else {

                this.labels.w_from = this.$cache.from.outerWidth(false);
                this.labels.p_from_fake = this.labels.w_from / this.coords.w_rs * 100;
                this.labels.p_from_left = this.coords.p_from_fake + (this.coords.p_handle / 2) - (this.labels.p_from_fake / 2);
                this.labels.p_from_left = this.toFixed(this.labels.p_from_left);
                this.labels.p_from_left = this.checkEdges(this.labels.p_from_left, this.labels.p_from_fake);

                this.labels.w_to = this.$cache.to.outerWidth(false);
                this.labels.p_to_fake = this.labels.w_to / this.coords.w_rs * 100;
                this.labels.p_to_left = this.coords.p_to_fake + (this.coords.p_handle / 2) - (this.labels.p_to_fake / 2);
                this.labels.p_to_left = this.toFixed(this.labels.p_to_left);
                this.labels.p_to_left = this.checkEdges(this.labels.p_to_left, this.labels.p_to_fake);

                this.labels.w_single = this.$cache.single.outerWidth(false);
                this.labels.p_single_fake = this.labels.w_single / this.coords.w_rs * 100;
                this.labels.p_single_left = ((this.labels.p_from_left + this.labels.p_to_left + this.labels.p_to_fake) / 2) - (this.labels.p_single_fake / 2);
                this.labels.p_single_left = this.toFixed(this.labels.p_single_left);
                this.labels.p_single_left = this.checkEdges(this.labels.p_single_left, this.labels.p_single_fake);

            }
        },



        // =============================================================================================================
        // Drawings

        /**
         * Main function called in request animation frame
         * to update everything
         */
        updateScene: function () {
            if (this.raf_id) {
                cancelAnimationFrame(this.raf_id);
                this.raf_id = null;
            }

            clearTimeout(this.update_tm);
            this.update_tm = null;

            if (!this.options) {
                return;
            }

            this.drawHandles();

            if (this.is_active) {
                this.raf_id = requestAnimationFrame(this.updateScene.bind(this));
            } else {
                this.update_tm = setTimeout(this.updateScene.bind(this), 300);
            }
        },

        /**
         * Draw handles
         */
        drawHandles: function () {
            var held = null;

            this.coords.w_rs = this.$cache.rs.outerWidth(false);

            if (!this.coords.w_rs) {
                return;
            }

            // #988: the base calculation of a new width clears the target, which
            // also says which handle a drag holds and which one the arrow keys
            // move. It is kept here and put back below. The other three are
            // passes of calc(), not handles. x_pointer is null after a resize:
            // the last pointer position belongs to the old track, so a redraw
            // forced before the next move or key (page code that sends a
            // release or throws) must not calculate the handle from it.
            if ((this.coords.w_rs !== this.coords.w_rs_old || (this.force_redraw && this.coords.x_pointer === null)) &&
                    this.target !== "base" && this.target !== "base_geometry" && this.target !== "click") {
                held = this.target;
                this.target = null;
            }

            if (this.coords.w_rs !== this.coords.w_rs_old) {
                // #888: a slider that has never been drawn (built hidden)
                // draws the pair it settled without a width (see calc()) as
                // settled on its first draw; settling it again could move a
                // percent that started off the step scale, which the same
                // slider built visible would not do. A slider drawn before
                // settles again at a new width, as any resize does.
                if (this.target !== "base_geometry" || this.coords.w_rs_old) {
                    this.target = "base";
                }
                // A resize itself fires no onChange, also when it settles the
                // value. #988: a click, a key or a move that waits for this
                // draw has changed the result already, and that one does. Not
                // compared with ===: a min or max that is not a number makes
                // the value NaN, which never equals itself.
                this.is_resize = !(this.old_from < this.result.from || this.old_from > this.result.from ||
                    this.old_to < this.result.to || this.old_to > this.result.to);
            }

            if (this.coords.w_rs !== this.coords.w_rs_old || this.force_redraw) {
                this.setMinMax();
                this.calc(true);
                if (held) {
                    this.target = held;
                    this.coords.x_pointer = null;
                }
                this.drawLabels();
                if (this.options.grid) {
                    this.calcGridMargin();
                    this.calcGridLabels();
                }
                this.force_redraw = true;
                // The grid measures the track again: page code may have hidden it.
                if (held && this.coords.w_rs) {
                    // The pointer's offset inside the handle is the same number
                    // of pixels, so another percent of the new width. The two
                    // offsets of an interval drag (p_gap_left, p_gap_right) are
                    // shares of the scale and stay. Done together with w_rs_old
                    // below: a prettify function that throws before this line
                    // must not have it done twice.
                    this.coords.p_gap = this.toFixed(this.coords.p_gap * this.coords.w_rs_old / this.coords.w_rs);

                    // A held handle has left the pointer. It returns to it at
                    // the next move; a release without one keeps the value
                    // (#935).
                    this.coords.x_gap = this.$cache.rs.offset().left;
                    this.pointer_moved = false;

                    // #507: two handles on one value are told apart by the side
                    // the pointer goes to, counted from where the pressed one
                    // stands now (a limit can hold them a little apart).
                    this.coords.p_pointer = (held === "to" ? this.coords.p_to_fake : this.coords.p_from_fake) + this.coords.p_gap;
                    this.coincident_pending_x = this.coords.x_gap + this.coords.w_rs / 100 * this.coords.p_pointer;
                }
                this.coords.w_rs_old = this.coords.w_rs;
                this.drawShadow();
            }

            if (!this.coords.w_rs) {
                return;
            }

            if (!this.dragging && !this.force_redraw && !this.is_key) {
                return;
            }

            if (this.old_from !== this.result.from || this.old_to !== this.result.to || this.force_redraw || this.is_key) {

                this.drawLabels();

                this.$cache.bar[0].style.left = this.coords.p_bar_x + "%";
                this.$cache.bar[0].style.width = this.coords.p_bar_w + "%";

                if (this.options.type === "single") {
                    this.$cache.bar[0].style.left = 0;
                    this.$cache.bar[0].style.width = this.coords.p_bar_w + this.coords.p_bar_x + "%";

                    this.$cache.s_single[0].style.left = this.coords.p_single_fake + "%";

                    this.$cache.single[0].style.left = this.labels.p_single_left + "%";
                } else {
                    this.$cache.s_from[0].style.left = this.coords.p_from_fake + "%";
                    this.$cache.s_to[0].style.left = this.coords.p_to_fake + "%";

                    if (this.old_from !== this.result.from || this.force_redraw) {
                        this.$cache.from[0].style.left = this.labels.p_from_left + "%";
                    }
                    if (this.old_to !== this.result.to || this.force_redraw) {
                        this.$cache.to[0].style.left = this.labels.p_to_left + "%";
                    }

                    this.$cache.single[0].style.left = this.labels.p_single_left + "%";
                }

                this.writeToInput();

                // #851: pointerUp()'s forced redraw re-enters this block
                // even when the last pointer-move tick already drew this
                // exact value (the normal way most mouse/touch drags end),
                // so onChange must be gated on an actual value delta, not
                // just on force_redraw/is_key. Computed once here, before
                // old_from/old_to are overwritten below, and used for both
                // the change/input DOM events and onChange.
                // #985: a page listener for these events may call update(),
                // which draws again before old_from/old_to are overwritten.
                // A pair that is being reported already is not a change for
                // that inner draw: it would report it again, without end.
                var changed = (this.old_from !== this.result.from || this.old_to !== this.result.to) &&
                    (this.sent_from !== this.result.from || this.sent_to !== this.result.to);
                // #985: decided before the events, because the inner draw
                // clears the flags that hold onChange back for an update()
                // or a resize.
                var by_user = changed && !this.is_resize && !this.is_update && !this.is_start && !this.is_finish;

                if (changed && !this.is_start) {
                    this.sent_from = this.result.from;
                    this.sent_to = this.result.to;
                    try {
                        this.$cache.input.trigger("change");
                        this.$cache.input.trigger("input");
                    } finally {
                        // A listener that throws must not leave the pair
                        // marked: the next draw reports it again, unless a
                        // draw inside an earlier listener has stored it.
                        this.sent_from = null;
                        this.sent_to = null;
                    }
                }

                this.old_from = this.result.from;
                this.old_to = this.result.to;

                // callbacks call
                if (by_user) {
                    this.callOnChange();
                }
                if (this.is_key || this.is_click) {
                    this.is_key = false;
                    this.is_click = false;
                    this.callOnFinish();
                }

                this.is_update = false;
                this.is_resize = false;
                this.is_finish = false;
            }

            this.is_start = false;
            this.is_key = false;
            this.is_click = false;
            this.force_redraw = false;
        },

        /**
         * Draw labels
         * measure labels collisions
         * collapse close labels
         */
        drawLabels: function () {
            if (!this.options) {
                return;
            }

            var values_num = this.options.values.length;
            var p_values = this.options.p_values;
            var text_single;
            var text_from;
            var text_to;
            var from_pretty;
            var to_pretty;

            if (this.options.hide_from_to) {
                return;
            }

            if (this.options.type === "single") {

                if (values_num) {
                    text_single = this.decorate(p_values[this.result.from]);
                    this.$cache.single.html(text_single);
                } else {
                    from_pretty = this._prettify(this.result.from);

                    text_single = this.decorate(from_pretty, this.result.from);
                    this.$cache.single.html(text_single);
                }

                this.calcLabels();

                if (this.labels.p_single_left < this.labels.p_min + 1) {
                    this.$cache.min[0].style.visibility = "hidden";
                } else {
                    this.$cache.min[0].style.visibility = "visible";
                }

                if (this.labels.p_single_left + this.labels.p_single_fake > 100 - this.labels.p_max - 1) {
                    this.$cache.max[0].style.visibility = "hidden";
                } else {
                    this.$cache.max[0].style.visibility = "visible";
                }

            } else {

                if (values_num) {

                    if (this.options.decorate_both) {
                        text_single = this.decorate(p_values[this.result.from]);
                        text_single += this.options.values_separator;
                        text_single += this.decorate(p_values[this.result.to]);
                    } else {
                        text_single = this.decorate(p_values[this.result.from] + this.options.values_separator + p_values[this.result.to]);
                    }
                    text_from = this.decorate(p_values[this.result.from]);
                    text_to = this.decorate(p_values[this.result.to]);

                    this.$cache.single.html(text_single);
                    this.$cache.from.html(text_from);
                    this.$cache.to.html(text_to);

                } else {
                    from_pretty = this._prettify(this.result.from);
                    to_pretty = this._prettify(this.result.to);

                    if (this.options.decorate_both) {
                        text_single = this.decorate(from_pretty, this.result.from);
                        text_single += this.options.values_separator;
                        text_single += this.decorate(to_pretty, this.result.to);
                    } else {
                        text_single = this.decorate(from_pretty + this.options.values_separator + to_pretty, this.result.to);
                    }
                    text_from = this.decorate(from_pretty, this.result.from);
                    text_to = this.decorate(to_pretty, this.result.to);

                    this.$cache.single.html(text_single);
                    this.$cache.from.html(text_from);
                    this.$cache.to.html(text_to);

                }

                this.calcLabels();

                var min = Math.min(this.labels.p_single_left, this.labels.p_from_left),
                    single_left = this.labels.p_single_left + this.labels.p_single_fake,
                    to_left = this.labels.p_to_left + this.labels.p_to_fake,
                    max = Math.max(single_left, to_left);

                if (this.labels.p_from_left + this.labels.p_from_fake >= this.labels.p_to_left) {
                    this.$cache.from[0].style.visibility = "hidden";
                    this.$cache.to[0].style.visibility = "hidden";
                    this.$cache.single[0].style.visibility = "visible";

                    if (this.result.from === this.result.to) {
                        if (this.target === "from") {
                            this.$cache.from[0].style.visibility = "visible";
                        } else if (this.target === "to") {
                            this.$cache.to[0].style.visibility = "visible";
                        } else {
                            // #898: no target, or one that is not a single handle
                            // ("both_one" after a drag_interval track click and the
                            // key presses that follow it, "both" for a bar drag),
                            // shows the from label. With the handles on one value
                            // its text and place are the to label's; before this,
                            // those targets left every value label hidden.
                            this.$cache.from[0].style.visibility = "visible";
                        }
                        this.$cache.single[0].style.visibility = "hidden";
                        max = to_left;
                    } else {
                        this.$cache.from[0].style.visibility = "hidden";
                        this.$cache.to[0].style.visibility = "hidden";
                        this.$cache.single[0].style.visibility = "visible";
                        max = Math.max(single_left, to_left);
                    }
                } else {
                    this.$cache.from[0].style.visibility = "visible";
                    this.$cache.to[0].style.visibility = "visible";
                    this.$cache.single[0].style.visibility = "hidden";
                }

                if (min < this.labels.p_min + 1) {
                    this.$cache.min[0].style.visibility = "hidden";
                } else {
                    this.$cache.min[0].style.visibility = "visible";
                }

                if (max > 100 - this.labels.p_max - 1) {
                    this.$cache.max[0].style.visibility = "hidden";
                } else {
                    this.$cache.max[0].style.visibility = "visible";
                }

            }
        },

        /**
         * Draw shadow intervals
         */
        drawShadow: function () {
            var o = this.options,
                c = this.$cache,

                is_from_min = typeof o.from_min === "number" && !isNaN(o.from_min),
                is_from_max = typeof o.from_max === "number" && !isNaN(o.from_max),
                is_to_min = typeof o.to_min === "number" && !isNaN(o.to_min),
                is_to_max = typeof o.to_max === "number" && !isNaN(o.to_max),

                from_min,
                from_max,
                to_min,
                to_max;

            if (o.type === "single") {
                if (o.from_shadow && (is_from_min || is_from_max)) {
                    from_min = this.convertToPercent(is_from_min ? o.from_min : o.min);
                    from_max = this.convertToPercent(is_from_max ? o.from_max : o.max) - from_min;
                    from_min = this.toFixed(from_min - (this.coords.p_handle / 100 * from_min));
                    from_max = this.toFixed(from_max - (this.coords.p_handle / 100 * from_max));
                    from_min = from_min + (this.coords.p_handle / 2);

                    c.shad_single[0].style.display = "block";
                    c.shad_single[0].style.left = from_min + "%";
                    c.shad_single[0].style.width = from_max + "%";
                } else {
                    c.shad_single[0].style.display = "none";
                }
            } else {
                if (o.from_shadow && (is_from_min || is_from_max)) {
                    from_min = this.convertToPercent(is_from_min ? o.from_min : o.min);
                    from_max = this.convertToPercent(is_from_max ? o.from_max : o.max) - from_min;
                    from_min = this.toFixed(from_min - (this.coords.p_handle / 100 * from_min));
                    from_max = this.toFixed(from_max - (this.coords.p_handle / 100 * from_max));
                    from_min = from_min + (this.coords.p_handle / 2);

                    c.shad_from[0].style.display = "block";
                    c.shad_from[0].style.left = from_min + "%";
                    c.shad_from[0].style.width = from_max + "%";
                } else {
                    c.shad_from[0].style.display = "none";
                }

                if (o.to_shadow && (is_to_min || is_to_max)) {
                    to_min = this.convertToPercent(is_to_min ? o.to_min : o.min);
                    to_max = this.convertToPercent(is_to_max ? o.to_max : o.max) - to_min;
                    to_min = this.toFixed(to_min - (this.coords.p_handle / 100 * to_min));
                    to_max = this.toFixed(to_max - (this.coords.p_handle / 100 * to_max));
                    to_min = to_min + (this.coords.p_handle / 2);

                    c.shad_to[0].style.display = "block";
                    c.shad_to[0].style.left = to_min + "%";
                    c.shad_to[0].style.width = to_max + "%";
                } else {
                    c.shad_to[0].style.display = "none";
                }
            }
        },



        /**
         * Write values to input element
         */
        writeToInput: function () {
            if (this.options.type === "single") {
                if (this.options.values.length) {
                    this.$cache.input.prop("value", this.result.from_value);
                } else {
                    this.$cache.input.prop("value", this.result.from);
                }
                this.$cache.input.data("from", this.result.from);
            } else {
                if (this.options.values.length) {
                    this.$cache.input.prop("value", this.result.from_value + this.options.input_values_separator + this.result.to_value);
                } else {
                    this.$cache.input.prop("value", this.result.from + this.options.input_values_separator + this.result.to);
                }
                this.$cache.input.data("from", this.result.from);
                this.$cache.input.data("to", this.result.to);
            }
        },



        // =============================================================================================================
        // Callbacks

        callOnStart: function () {
            this.writeToInput();

            if (this.options.onStart && typeof this.options.onStart === "function") {
                if (this.options.scope) {
                    this.options.onStart.call(this.options.scope, this.result);
                } else {
                    this.options.onStart(this.result);
                }
            }
        },
        callOnChange: function () {
            // #974: a page listener for the input's change or input event,
            // fired just before this, may have called destroy().
            if (!this.options) {
                return;
            }

            this.writeToInput();

            if (this.options.onChange && typeof this.options.onChange === "function") {
                if (this.options.scope) {
                    this.options.onChange.call(this.options.scope, this.result);
                } else {
                    this.options.onChange(this.result);
                }
            }
        },
        callOnFinish: function () {
            // #974: onChange, or a page listener for the input's change or
            // input event, may have called destroy() in the same draw.
            if (!this.options) {
                return;
            }

            this.writeToInput();

            if (this.options.onFinish && typeof this.options.onFinish === "function") {
                if (this.options.scope) {
                    this.options.onFinish.call(this.options.scope, this.result);
                } else {
                    this.options.onFinish(this.result);
                }
            }
        },
        callOnUpdate: function () {
            this.writeToInput();

            if (this.options.onUpdate && typeof this.options.onUpdate === "function") {
                if (this.options.scope) {
                    this.options.onUpdate.call(this.options.scope, this.result);
                } else {
                    this.options.onUpdate(this.result);
                }
            }
        },
        /**
         * Fires onInit callback
         *
         * Fires exactly once per construction, right after the initial
         * render pass (init() calls this.drawHandles() directly, then
         * this.callOnInit(), before arming the idle render loop) -- unlike
         * onStart, which fires before that pass. DOM edits made inside
         * onInit therefore stick, where the same edit made inside onStart
         * would be overwritten by that first render. Exception: a
         * container hidden (zero width) at construction has no real render
         * yet at this point (drawHandles() bails out early when the
         * container has no width), so an edit made here does not survive
         * the later render that runs once the container becomes visible.
         * The data it receives is settled all the same (#888, #897).
         */
        callOnInit: function () {
            if (!this.options) {
                return;
            }

            this.writeToInput();

            if (this.options.onInit && typeof this.options.onInit === "function") {
                if (this.options.scope) {
                    this.options.onInit.call(this.options.scope, this.result);
                } else {
                    this.options.onInit(this.result);
                }
            }
        },




        // =============================================================================================================
        // Service methods

        toggleInput: function () {
            this.$cache.input.toggleClass("irs-hidden-input");

            // #919: the second call of a pair (update(), destroy()) used to
            // removeProp("tabindex") here. From jQuery 2.0 that does nothing
            // to a built-in property (a tabindex the page set survived, and
            // so did the plugin's -1); on 1.x it wrote tabindex="0" over
            // whatever the input had, a tabindex the page might have changed
            // included.
            // init() sets -1 again right after update()'s call, so dropping
            // it changes nothing while the slider is alive; destroy() puts
            // the input's own tabindex back itself.
            if (this.has_tab_index) {
                this.$cache.input.prop("tabindex", -1);
            }

            this.has_tab_index = !this.has_tab_index;
        },

        /**
         * Convert real value to percent
         *
         * @param value {Number} X in real
         * @param no_min {boolean=} don't use min value
         * @returns {Number} X in percent
         */
        convertToPercent: function (value, no_min) {
            var diapason = this.options.max - this.options.min,
                one_percent = diapason / 100,
                val, percent;

            if (!diapason || !isFinite(diapason)) {
                this.no_diapason = true;
                return 0;
            }

            if (no_min) {
                val = value;
            } else {
                val = value - this.options.min;
            }

            percent = val / one_percent;

            return this.toFixed(percent);
        },

        /**
         * Count the number of decimal places in a number.
         *
         * #684: Number#toString() switches to exponent notation for
         * |x| < 1e-6 (e.g. "1e-8") and |x| >= 1e21 (e.g. "2.5e+21"), so a
         * plain split on "." either finds nothing or a "." that belongs to
         * the mantissa, not the whole number. Split the mantissa and
         * exponent apart first in that case and derive the decimal count
         * from both.
         *
         * @param num {Number}
         * @returns {Number} number of decimal places (0 when there are none)
         */
        getDecimalPlaces: function (num) {
            var num_str = num.toString(),
                e_index = num_str.indexOf("e"),
                mantissa, exponent, mantissa_decimals, decimals;

            // Number#toString() emits a lowercase "e" only; validate() has
            // already coerced every option this sees to a Number.
            if (e_index === -1) {
                decimals = num_str.split(".")[1] ? num_str.split(".")[1].length : 0;
            } else {
                mantissa = num_str.slice(0, e_index);
                exponent = parseInt(num_str.slice(e_index + 1), 10);
                mantissa_decimals = mantissa.split(".")[1] ? mantissa.split(".")[1].length : 0;
                decimals = Math.max(0, mantissa_decimals - exponent);
            }

            // Number#toFixed() throws above 20 digits on the ES3/ES5 engines
            // this file targets (the toFixed helper below relies on the same
            // ceiling), so never hand back more than that.
            return Math.min(20, decimals);
        },

        /**
         * Convert percent to real values
         *
         * @param percent {Number} X in percent
         * @param no_fit {boolean=} skip the #958 fit (fitStepValue() itself
         *   converts step positions with it)
         * @param no_max {boolean=} internal, for the two probes of step
         *   positions only (fitStepValue() and gridPercentOf()): skip the
         *   #938 return, so the position of max reads as it did before #938
         * @returns {Number} X in real
         */
        convertToValue: function (percent, no_fit, no_max) {
            var min = this.options.min,
                max = this.options.max,
                min_decimals = this.getDecimalPlaces(min),
                max_decimals = this.getDecimalPlaces(max),
                min_length, max_length,
                avg_decimals = 0,
                abs = 0;

            if (percent === 0) {
                return this.options.min;
            }
            if (percent === 100) {
                return this.options.max;
            }

            // #938: max is also reported at its own position, which is not
            // always 100 %. That position is (max - min) divided by one
            // percent of the value range: on {min: 0, max: 3.3}
            // 3.3 / 0.033 evaluates to 99.99999999999999, and on
            // {min: -0.05, max: 200.95} the division gives
            // 100.00000000000001. Rounded to the step like any other
            // position, it reported 3 (step 1) and 200.9 (step 0.5) for a
            // handle on max. The comparison is exact on purpose:
            // checkDiapason() returns convertToPercent(max) for a handle
            // clamped to max, and calcBaseReal() divides the same way. A
            // step position next to max can sit closer to it than any
            // tolerance would allow. In a zero value range
            // convertToPercent() answers 0, and 0 has already returned min
            // above. `no_max` switches the return off for the probes in
            // fitStepValue() and gridPercentOf(), which have to read what
            // a step position reported before #938.
            if (!no_max && percent === this.convertToPercent(this.options.max)) {
                return this.options.max;
            }

            // #869: with step_from_min every value is min plus a whole number
            // of steps (min, min + step, min + 2 * step, ... plus max). The
            // rounding at the end only cleans binary float noise off a scale
            // point the arithmetic has already placed, which is why it takes
            // the widest decimal count of step, min and max instead of the
            // step's alone. No negative-min shift is needed here: the distance
            // is measured from min, wherever min sits. validate() guarantees
            // step > 0. The clamp helpers (checkDiapason, checkMinInterval,
            // checkMaxInterval) compare values exactly but hand the limit back
            // as a percent, and the next convertToValue() call rounds that
            // percent onto the nearest scale point, so a from_min/from_max/
            // to_min/to_max, min_interval or max_interval that is not on the
            // scale is crossed by up to half a step (the branch below does the
            // same for integer steps with a min at or above zero). The branch
            // below rounds to the step's decimals, so with a min at or above
            // zero an integer step lands on whole numbers and the min's
            // fraction is dropped (a negative min is shifted first, see #760
            // below); it stays byte-identical while step_from_min is off,
            // which is the default. #881: with the other handle on min or
            // max, the min_interval clamp is settled by fitEndInterval()
            // instead.
            if (this.options.step_from_min) {
                var step_offset = (this.options.max - this.options.min) / 100 * percent,
                    step_count = Math.round(step_offset / this.options.step),
                    step_value = this.options.min + (step_count * this.options.step),
                    step_precision = Math.max(this.getDecimalPlaces(this.options.step), min_decimals, max_decimals);

                if (step_precision) {
                    step_value = +step_value.toFixed(step_precision);
                } else {
                    step_value = this.toFixed(step_value);
                }

                if (step_value < this.options.min) {
                    step_value = this.options.min;
                } else if (step_value > this.options.max) {
                    step_value = this.options.max;
                }

                return step_value;
            }

            if (min_decimals) {
                min_length = min_decimals;
                avg_decimals = min_length;
            }
            if (max_decimals) {
                max_length = max_decimals;
                avg_decimals = max_length;
            }
            if (min_length && max_length) {
                avg_decimals = (min_length >= max_length) ? min_length : max_length;
            }

            if (min < 0) {
                abs = Math.abs(min);
                min = +(min + abs).toFixed(avg_decimals);
                max = +(max + abs).toFixed(avg_decimals);
            }

            // #760: the pre-shift rounding uses the step's own decimals
            // only, unchanged from 2.4.1. For a negative min the shift
            // above moves the origin to exactly 0 (x + (-x) is +0 in IEEE
            // 754), so the lattice here is k * step; rounding to the
            // ORIGINAL min's decimals instead would land BETWEEN lattice
            // points -- for the reporter's {min: -39.9, max: 111, step: 1}
            // the 25/50/75 % grid ticks would read -2.2 / 35.6 / 73.3
            // instead of -1.9 / 35.1 / 73.1. min's own
            // decimals come back through the subtraction below and are
            // handled by the final rounding. For min >= 0 there is no
            // shift, so this rounding is left unwidened on purpose:
            // widening it would move {min: 0.01, step: 1}'s values such as
            // 1, 2, 3 to 1.01, 2.01, 3.01 -- a behavior change kept out of
            // a patch release.
            var number = ((max - min) / 100 * percent) + min,
                string = this.getDecimalPlaces(this.options.step),
                precision,
                result;

            if (string) {
                number = +number.toFixed(string);
            } else {
                number = number / this.options.step;
                number = number * this.options.step;

                number = +number.toFixed(0);
            }

            if (abs) {
                number -= abs;
            }

            // #760: shifting back by `abs` can reintroduce binary float
            // noise (e.g. 38 - 39.9 = -1.8999999999999986) even though the
            // lattice point itself is correct. With a whole-number step the
            // final rounding therefore uses the decimals of min and max, so
            // the noise is cleaned up instead of round-tripped untouched
            // through toFixed(20). A fractional step keeps 2.4.1's rounding
            // to its own decimals: they already bound the result there (no
            // noise), and widening would move values, not just clean them
            // ({min: -198.53, step: 0.5}: -197.7 would become -197.73), a
            // change kept for a minor release.
            precision = string ? string : Math.max(min_decimals, max_decimals);

            if (precision) {
                result = +number.toFixed(precision);
            } else {
                result = this.toFixed(number);
            }

            if (result < this.options.min) {
                result = this.options.min;
            } else if (result > this.options.max) {
                result = this.options.max;
            }

            // #958: the rounding above loses part of the value in one case
            // only: a negative min with more decimals than the step, whose
            // extra decimals the rounding after the shift drops. There a
            // value converted to its position and back can come out a unit
            // lower or higher, see fitStepValue().
            if (abs && string && min_decimals > string && !no_fit) {
                result = this.fitStepValue(percent, result);
            }

            return result;
        },

        /**
         * #958: the value a step position reports, for the position of that
         * value, so a reported value survives every later recalculation.
         *
         * With a negative min, convertToValue() shifts the scale by -min,
         * rounds to the step's decimals, shifts back and rounds to the
         * step's decimals again. When min has more decimals than the step,
         * the second rounding drops them, and when what it drops is exactly
         * half a unit ({min: -0.395, step: 0.25}: -0.145 is reported as
         * -0.15), converting the reported value back to its position
         * brings the half back as an exact tie (0.245) that binary rounding
         * settles either way: 0.24 - 0.395 reports -0.16. Every
         * recalculation (build, update(), reset(), a resize, keys, a click,
         * a drag through checkDiapason()) converts the value to its position
         * and back, so the value kept moving: -0.15 to -0.16, 0.1 to 0.09,
         * 0.08, 0.07.
         *
         * The step position the value belongs to is one of the three around
         * `percent` (a reported value is never more than half a step from
         * its position). When one of them, other than min, a position at
         * or past 100 % and `percent` itself, reports a value that converts
         * to exactly `percent`, that value is returned. Otherwise `value`
         * comes back unchanged: a value no step position reports (a start
         * value off the scale, #900) converts as it did before.
         *
         * Converting a handle's position never calls fitStepValue() with
         * max's own position, because convertToValue() returns max there first
         * (#938); only gridPercentOf()'s probe, which switches that return
         * off, gets this far with it. The probe of the three positions
         * below switches the return off as well (`no_max`) and reads each
         * position as it reported before #938. Where max's position is
         * itself a step position, a hair under 100 %
         * ({min: -0.05, max: 8.55, step: 0.2}), 2.6.1
         * reported the value before max there (8.5) and wrote it into the
         * input at the end of the track, so that value still has to convert
         * to itself as a start value or a limit. If the probe answered max,
         * 8.5 would match no position, plain rounding would give 8.4, and
         * the next conversion 8.3.
         *
         * The three positions are m0 - 1, m0 and m0 + 1, visited by offset
         * (#958). Counting j itself up never ends once m0 is +-Infinity or
         * about 2^53 or more in size, because `j++` changes nothing there;
         * three ways get m0 that far: a per-handle limit far outside the
         * value range, a `to` far outside it in single type, and a
         * value range of more than 2^53 steps (there the position can be
         * inside the range: a start value, a click, a drag, a key or a
         * grid tick).
         *
         * @param percent {Number} the real percent being converted
         * @param value {Number} the value convertToValue() computed for it
         * @returns {Number} the value to report at `percent`
         */
        fitStepValue: function (percent, value) {
            var p_step = this.convertToPercent(this.options.step, true),
                m0, offset, j, p, v;

            if (!(p_step > 0)) {
                return value;
            }

            m0 = Math.round(percent / p_step);

            for (offset = -1; offset <= 1; offset++) {
                j = m0 + offset;
                p = this.toFixed(j * p_step);

                if (j <= 0 || p >= 100 || p === percent) {
                    continue;
                }

                v = this.convertToValue(p, true, true);

                if (v !== value && this.convertToPercent(v) === percent) {
                    return v;
                }
            }

            return value;
        },

        /**
         * Round percent value with step
         *
         * @param percent {Number}
         * @returns percent {Number} rounded
         */
        calcWithStep: function (percent) {
            // #896: a zero value range (min equal to max) has one position,
            // 0 %, and a step of 0 %, so it answers 0 without dividing. The
            // check compares min and max, so it does not depend on how p_step
            // rounds.
            if (this.options.min === this.options.max) {
                return 0;
            }

            var rounded = Math.round(percent / this.coords.p_step) * this.coords.p_step;

            if (rounded > 100) {
                rounded = 100;
            }
            if (percent === 100) {
                rounded = 100;
            }

            return this.toFixed(rounded);
        },

        /**
         * #302: with drag_over_limit enabled, the dragged handle pushes the
         * other handle along instead of clamping against it. The pushed
         * handle still obeys its own diapason (checkDiapason) and its own
         * from_fixed/to_fixed; min_interval is a mandatory gap preserved
         * while pushing -- once the pushed handle can't move far enough to
         * keep that gap open (own limit reached, or fixed), the dragged
         * handle clamps back so the gap is never violated. Mouse/touch drag
         * only -- calc()'s "from"/"to" cases guard this on !this.is_key so
         * keyboard keeps the old clamp (v1 scope).
         *
         * @param p_current {Number} dragged handle's real percent, already step-snapped AND already clamped to its own diapason (checkDiapason) -- the push target is computed from where the dragged handle actually ends up, not its raw pointer position
         * @param p_next {Number} other (pushed) handle's current real percent
         * @param next_min {Number|null} pushed handle's diapason min (from_min/to_min)
         * @param next_max {Number|null} pushed handle's diapason max (from_max/to_max)
         * @param next_fixed {Boolean} pushed handle's from_fixed/to_fixed
         * @param type {String} "from" or "to" -- which handle is being dragged
         * @returns {Object} { current: Number, next: Number } final real percents for both handles
         */
        pushHandle: function (p_current, p_next, next_min, next_max, next_fixed, type) {
            var min_gap = this.options.min_interval || 0,
                current = this.convertToValue(p_current),
                next = this.convertToValue(p_next),
                back = false,
                required;

            if (type === "from") {
                required = current + min_gap;

                if (!next_fixed && next < required) {
                    next = this.convertToValue(this.checkDiapason(this.convertToPercent(required), next_min, next_max));
                }

                if (next - current < min_gap) {
                    current = next - min_gap;
                    back = true;
                }
            } else {
                required = current - min_gap;

                if (!next_fixed && next > required) {
                    next = this.convertToValue(this.checkDiapason(this.convertToPercent(required), next_min, next_max));
                }

                if (current - next < min_gap) {
                    current = next + min_gap;
                    back = true;
                }
            }

            // #881: with the other handle on min or max, the clamp back goes
            // through fitEndInterval().
            return {
                current: back ? this.fitEndInterval(this.convertToPercent(current), next, type) : this.convertToPercent(current),
                next: this.convertToPercent(next)
            };
        },

        /**
         * #881: a min_interval clamp against a handle resting on min or max.
         * The clamp puts the handle on the other value minus (or plus)
         * min_interval, and convertToValue() rounds that position to the
         * step's decimals: on min 0.5, max 10.5, step 1 the from handle 1
         * below a to on 10.5 sits at 9.5 (90 %), which shows 10.
         *
         * When the other handle is exactly on min or max and the value
         * shown at p_clamped breaks min_interval, the handle goes to the
         * nearest point a drag can reach (a whole number of step percents, as
         * calcWithStep() places them) whose shown value holds it, but
         * only if the handles stay uncrossed and the handle stays inside its
         * own limits and inside min to max. Otherwise the function returns
         * p_clamped unchanged. It also returns it unchanged with
         * step_from_min (nearest-point rounding is documented there), in
         * values mode, on a drag_interval move of the
         * whole interval, with max_interval set, and when the other handle
         * is outside its own limits. With max_interval set the
         * point that holds min_interval can break max_interval instead, and
         * that would only swap one broken interval for the other. The other
         * handle ends up outside its own limits only when the limits leave
         * no valid pair (#894); the handles then stay crossed, as they were
         * before.
         *
         * Two points are enough: a reported value is within half a step of
         * its point, and the clamp falls short by at most half a step, so the
         * point nearest p_clamped or the next one away holds.
         *
         * @param p_clamped {Number} real percent the clamp put the handle on
         * @param next {Number} the other handle's value
         * @param type {String} "from" or "to", the handle being clamped
         * @returns {Number} real percent
         */
        fitEndInterval: function (p_clamped, next, type) {
            var o = this.options,
                p_step = this.convertToPercent(o.step, true),
                noise = (o.max - o.min) * 1e-9,
                down = type === "from",
                lo = down ? o.from_min : o.to_min,
                hi = down ? o.from_max : o.to_max,
                m = Math.round(p_clamped / p_step),
                i, p, value;

            if (!o.min_interval || o.max_interval || o.step_from_min || o.values.length || this.old_min_interval !== null ||
                    !(p_step > 0) || (next !== o.min && next !== o.max) ||
                    (typeof (down ? o.to_min : o.from_min) === "number" && next < (down ? o.to_min : o.from_min)) ||
                    (typeof (down ? o.to_max : o.from_max) === "number" && next > (down ? o.to_max : o.from_max)) ||
                    (down ? next - this.convertToValue(p_clamped) : this.convertToValue(p_clamped) - next) >= o.min_interval - noise) {
                return p_clamped;
            }

            for (i = 0; i < 2; i++, m += down ? -1 : 1) {
                p = this.toFixed(Math.min(100, m * p_step));
                value = this.convertToValue(p);

                if ((down ? next - value : value - next) >= o.min_interval - noise) {
                    if ((down ? value <= next : value >= next) && value >= o.min && value <= o.max &&
                            (typeof lo !== "number" || value >= lo) && (typeof hi !== "number" || value <= hi)) {
                        return p;
                    }
                    break;
                }
            }

            return p_clamped;
        },

        checkMinInterval: function (p_current, p_next, type) {
            var o = this.options,
                current,
                next;

            if (!o.min_interval) {
                return p_current;
            }

            current = this.convertToValue(p_current);
            next = this.convertToValue(p_next);

            if (type === "from") {

                if (next - current < o.min_interval) {
                    return this.fitEndInterval(this.convertToPercent(next - o.min_interval), next, type);
                }

            } else {

                if (current - next < o.min_interval) {
                    return this.fitEndInterval(this.convertToPercent(next + o.min_interval), next, type);
                }

            }

            return this.convertToPercent(current);
        },

        checkMaxInterval: function (p_current, p_next, type) {
            var o = this.options,
                current,
                next;

            if (!o.max_interval) {
                return p_current;
            }

            current = this.convertToValue(p_current);
            next = this.convertToValue(p_next);

            if (type === "from") {

                if (next - current > o.max_interval) {
                    current = next - o.max_interval;
                }

            } else {

                if (current - next > o.max_interval) {
                    current = next + o.max_interval;
                }

            }

            return this.convertToPercent(current);
        },

        checkDiapason: function (p_num, min, max) {
            var num = this.convertToValue(p_num),
                o = this.options;

            if (typeof min !== "number") {
                min = o.min;
            }

            if (typeof max !== "number") {
                max = o.max;
            }

            if (num < min) {
                num = min;
            }

            if (num > max) {
                num = max;
            }

            return this.convertToPercent(num);
        },

        toFixed: function (num) {
            num = num.toFixed(20);
            return +num;
        },

        _prettify: function (num) {
            if (!this.options.prettify_enabled) {
                // #889: the readme documents every *_pretty callback field as a string; with
                // prettify disabled this used to hand back the number itself, so code that
                // concatenates or compares from_pretty/to_pretty as text got a number instead.
                return String(num);
            }

            if (this.options.prettify && typeof this.options.prettify === "function") {
                return this.options.prettify(num);
            } else {
                return this.prettify(num);
            }
        },

        /**
         * The built-in thousands-separator formatting.
         *
         * #887: the separator groups digits only, never a fraction. Grouping the text as
         * one whole string (as this used to do) put a separator inside a longer
         * fraction, e.g. 1.2345 -> "1.2 345", the issue's own example. A "." counts as a
         * decimal point only when a digit sits on both sides of it: /\d+(?:\.\d+)?/g
         * matches a plain digit run or a true decimal number, and the callback groups
         * only the part before the "." and appends the "." and the digits after it
         * untouched. This also covers a raw string entry from values mode with
         * prettify_all_values (#276), e.g. "Jan.10000": its "." has no digit before it,
         * so the "." is not part of any match and the digit run after it groups like any
         * other, "Jan.10 000". A value with no fraction, or one of three digits or fewer
         * either side of a real decimal point, renders exactly as it always has. The sign
         * needs no explicit handling either way: "-" matches neither regex below, so it
         * is left exactly where it started.
         * @param {number|string} num
         * @returns {string}
         */
        prettify: function (num) {
            var separator = this.options.prettify_separator;

            return num.toString().replace(/\d+(?:\.\d+)?/g, function (run) {
                var dot_index = run.indexOf(".");
                var int_part = dot_index === -1 ? run : run.slice(0, dot_index);
                var fraction = dot_index === -1 ? "" : run.slice(dot_index);

                return int_part.replace(/(\d{1,3}(?=(?:\d\d\d)+(?!\d)))/g, "$1" + separator) + fraction;
            });
        },

        /**
         * Shared fallback chain for the per-surface prettify options (#306):
         * the surface's own option function if set, else the shared
         * `prettify` option (and, through it, the built-in thousands-
         * separator formatting) via _prettify(). prettify_enabled: false
         * disables this surface too, same as the default prettify -- and, like _prettify()
         * (#889), returns the number as a string, so result.min_pretty/max_pretty stay
         * strings whether or not prettify is on.
         * @param {string} option_name "prettify_min_max" (the grid has its own chain, _prettifyGrid())
         * @param {number} num
         * @returns {string|*} a string when prettify is disabled or the built-in formatting runs;
         *   whatever a custom option_name/prettify function returns otherwise, uncoerced
         */
        _prettifySurface: function (option_name, num) {
            if (!this.options.prettify_enabled) {
                return String(num);
            }

            if (this.options[option_name] && typeof this.options[option_name] === "function") {
                return this.options[option_name](num);
            }

            return this._prettify(num);
        },

        /**
         * Format a number for the grid tick labels (#306): prettify_grid, then the shared prettify, then the
         * built-in formatting. #906: a formatter that returns undefined or null, or throws, hands the label on
         * to the next one in that chain, and a throw warns once per grid build; "" is an answer and blanks the
         * label. prettify_enabled: false returns the number itself, not a string: unlike from_pretty/to_pretty/
         * min_pretty/max_pretty (#889), no callback field carries a grid tick's text, and appendGrid() always
         * coerces this return with String() before it reaches the DOM, so the type here is never observable.
         * The min and max labels keep _prettifySurface(), without this guard, and return a string when disabled
         * too (#889).
         * @param {number} num
         * @returns {string|number}
         */
        _prettifyGrid: function (num) {
            var text;

            if (!this.options.prettify_enabled) {
                return num;
            }

            text = this._tryGridFormatter("prettify_grid", num);
            if (text === undefined || text === null) {
                text = this._tryGridFormatter("prettify", num);
            }
            if (text === undefined || text === null) {
                text = this.prettify(num);
            }

            return text;
        },

        /**
         * Call one formatter option for a grid label (#906). It is called as a method of the options object,
         * as _prettifySurface() calls it, so a formatter that reads `this` sees the same object. A throw
         * becomes undefined, so the label falls back, plus one console warning per grid build.
         * @param {string} option_name "prettify_grid" or "prettify"
         * @param {number} num
         * @returns {*} the formatter's answer; undefined when the option is not a function or throws
         */
        _tryGridFormatter: function (option_name, num) {
            var detail;

            if (typeof this.options[option_name] !== "function") {
                return undefined;
            }

            try {
                return this.options[option_name](num);
            } catch (e) {
                if (!this.grid_formatter_warned && typeof console !== "undefined" && console.warn) {
                    // #906: building the warning text must not itself throw -- a thrown value with no
                    // string form (e.g. Object.create(null), which has no toString) would otherwise
                    // escape this catch and break the very slider this fallback exists to keep alive.
                    detail = "";
                    try {
                        detail = " (" + e + ")";
                    } catch (x) {
                        detail = "";
                    }
                    console.warn(option_name + ": the function threw" + detail + ", so this grid label falls back to " +
                        (option_name === "prettify_grid" ? "prettify and then to " : "") + "the built-in formatting");
                    this.grid_formatter_warned = true;
                }
                return undefined;
            }
        },

        /**
         * Format a number for the min/max labels, falling back to the
         * shared `prettify` option when prettify_min_max is unset (#306).
         * @param {number} num
         * @returns {string|*} a string when prettify is disabled or the built-in formatting runs;
         *   whatever a custom prettify_min_max/prettify function returns otherwise, uncoerced
         */
        _prettifyMinMax: function (num) {
            return this._prettifySurface("prettify_min_max", num);
        },

        checkEdges: function (left, width) {
            if (!this.options.force_edges) {
                return this.toFixed(left);
            }

            if (left < 0) {
                left = 0;
            } else if (left > 100 - width) {
                left = 100 - width;
            }

            return this.toFixed(left);
        },

        /**
         * Find the values entry that one half of the input value names
         * (#880, and values given through data-values): the entry as the
         * slider will hold it. First the entry whose text equals the half as
         * written, so "20" finds the string "20" and the number 20 alike; then,
         * with values_raw off, the entry whose number has that text, as
         * validate() will hold it, so "20" also finds "20.0" and " 20". An
         * entry written exactly as the half wins over one that only holds the
         * same number, and an entry with no visible text is never matched by
         * its number. Called from the constructor, before validate() converts
         * number-like entries.
         *
         * @param text {String|undefined} one half of the input value
         * @param entries {Array|undefined} the JS values array, or the data-values list (split on its commas, or the elements of a JSON array)
         * @param trim {Boolean} compare each entry trimmed, as values_raw trims the entries of a comma-separated data-values
         * @param as_numbers {Boolean} values_raw is off: also compare the text of each number-like entry's number
         * @returns {Number} the entry's index, or -1 when there is no text, no entries, or no entry with that text
         */
        findValueIndex: function (text, entries, trim, as_numbers) {
            var entry, number, i;

            if (!text || !entries) {
                return -1;
            }

            for (i = 0; i < entries.length; i++) {
                entry = String(entries[i]);
                if (trim) {
                    entry = entry.replace(/^\s+|\s+$/g, "");
                }
                if (entry === text) {
                    return i;
                }
            }

            if (as_numbers) {
                for (i = 0; i < entries.length; i++) {
                    entry = entries[i];
                    // Only numbers and strings with visible text: validate()
                    // holds an empty or blank entry as 0, but "0" must not land
                    // on the empty entry a trailing comma leaves.
                    if (typeof entry === "number" || (typeof entry === "string" && /\S/.test(entry))) {
                        // the same conversion validate() applies with values_raw off
                        number = +entry;
                        if (!isNaN(number) && String(number) === text) {
                            return i;
                        }
                    }
                }
            }

            return -1;
        },

        validate: function () {
            var o = this.options,
                r = this.result,
                v = (o.values = o.values.slice()), // clone so validate never mutates the caller's array (#506)
                vl = v.length,
                value,
                prettify_option_name,
                grid_num_given,
                from_before,
                i;

            if (typeof o.min === "string") o.min = +o.min;
            if (typeof o.max === "string") o.max = +o.max;
            if (typeof o.from === "string") o.from = +o.from;
            if (typeof o.to === "string") o.to = +o.to;
            if (typeof o.step === "string") o.step = +o.step;

            if (typeof o.from_min === "string") o.from_min = +o.from_min;
            if (typeof o.from_max === "string") o.from_max = +o.from_max;
            if (typeof o.to_min === "string") o.to_min = +o.to_min;
            if (typeof o.to_max === "string") o.to_max = +o.to_max;

            // #906: grid_num becomes a whole number of at least 1. +Infinity means the 50-unit cap; a number
            // is rounded first; anything that rounds below 1, and anything that is not a number (NaN, null, a
            // boolean), falls back to the documented default 4, with one warning per slider when the grid is on
            // and grid_num decides the unit count (values mode and grid_snap decide it themselves). A value
            // above 50 is kept as given and capped where the grid is built, so options.grid_num reads back what
            // the user set. NaN and -Infinity fail the ">= 1" test by themselves. The warning prints the value
            // as given, before the string conversion ("abc", not NaN).
            grid_num_given = o.grid_num;
            if (typeof o.grid_num === "string") o.grid_num = +o.grid_num;
            if (o.grid_num === Number.POSITIVE_INFINITY) {
                o.grid_num = 50;
            } else if (typeof o.grid_num === "number" && Math.round(o.grid_num) >= 1) {
                o.grid_num = Math.round(o.grid_num);
            } else {
                if (o.grid && !o.values.length && !o.grid_snap && !this.grid_num_warned &&
                    typeof console !== "undefined" && console.warn) {
                    console.warn("grid_num: " + grid_num_given + " is not a whole number of at least 1, using 4");
                    this.grid_num_warned = true;
                }
                o.grid_num = 4;
            }

            // prettify, prettify_grid and prettify_min_max (#306) may each be given
            // as the name of a global function instead of a function reference
            // (#535), e.g. for data-* / JSON-only config where a function value
            // can't be expressed. Resolved once here per option, against window
            // (bracket access only, no eval) -- the binding is captured now, so
            // redefining window[name] later is only picked up by a later update()
            // that re-passes the string. Because update() re-runs validate(), this
            // still stays current across update({ prettify: "name" }) calls. Must run
            // before the values-mode loop below, which calls _prettify() per entry.
            // An unresolved (or denylisted, see prettify_denylist above) name is left
            // as-is and the surface falls back to the default formatter, same as any
            // other non-function value -- no throw either way.
            for (i = 0; i < prettify_option_names.length; i++) {
                prettify_option_name = prettify_option_names[i];

                if (typeof o[prettify_option_name] === "string" && o[prettify_option_name] !== "") {
                    if (prettify_denylist.indexOf(o[prettify_option_name]) !== -1) {
                        if (typeof console !== "undefined" && console.warn) {
                            console.warn(prettify_option_name + ": \"" + o[prettify_option_name] + "\" is not allowed, falling back to default number formatting");
                        }
                    } else if (typeof window[o[prettify_option_name]] === "function") {
                        o[prettify_option_name] = window[o[prettify_option_name]];
                    } else if (typeof console !== "undefined" && console.warn) {
                        console.warn(prettify_option_name + ": \"" + o[prettify_option_name] + "\" is not a function on window, falling back to default number formatting");
                    }
                }
            }

            if (o.max < o.min) {
                o.max = o.min;
            }

            if (vl) {
                o.p_values = [];
                o.min = 0;
                o.max = vl - 1;
                o.step = 1;
                o.grid_num = o.max;
                o.grid_snap = true;

                for (i = 0; i < vl; i++) {
                    // #505: values_raw keeps a values entry exactly as given
                    // instead of converting a numeric-looking string to a
                    // number. Entries that are already numbers are exempt, so
                    // values: [1000, 2000] still gets the thousands-separator
                    // prettify below whether values_raw is on or off.
                    // Turning values_raw on later through update() cannot restore
                    // entries this loop has already converted, because the clone
                    // holds numbers by then; pass values again in the same update() call.
                    if (o.values_raw && typeof v[i] !== "number") {
                        value = NaN;
                    } else {
                        value = +v[i];
                    }

                    if (!isNaN(value)) {
                        v[i] = value;
                        value = this._prettify(value);
                    } else if (o.prettify_all_values) {
                        // non-numeric entries are only prettified when explicitly
                        // opted in (#276), so a numeric-only custom prettify never
                        // starts receiving strings on an existing setup
                        value = this._prettify(v[i]);
                    } else {
                        value = v[i];
                    }

                    o.p_values.push(value);
                }
            }

            // #950: a non-finite min or max is invalid input; warn once per
            // slider, guarded for IE8 (console may not exist). bindEvents(),
            // calcBaseReal() and calcResult() keep the slider inert and its
            // result and input free of NaN.
            if (!vl && (o.min === Infinity || o.min === -Infinity || o.max === Infinity || o.max === -Infinity)) {
                if (!this.non_finite_range_warned && typeof console !== "undefined" && console.warn) {
                    console.warn("min and max must be finite numbers; the slider stays inert");
                    this.non_finite_range_warned = true;
                }
            }

            if (typeof o.from !== "number" || isNaN(o.from)) {
                o.from = o.min;
            }

            if (typeof o.to !== "number" || isNaN(o.to)) {
                o.to = o.max;
            }

            if (o.type === "single") {

                if (o.from < o.min) o.from = o.min;
                if (o.from > o.max) o.from = o.max;

            } else {

                if (o.from < o.min) o.from = o.min;
                if (o.from > o.max) o.from = o.max;

                if (o.to < o.min) o.to = o.min;
                if (o.to > o.max) o.to = o.max;

                if (this.update_check.from) {

                    if (this.update_check.from !== o.from) {
                        if (o.from > o.to) o.from = o.to;
                    }
                    if (this.update_check.to !== o.to) {
                        if (o.to < o.from) o.to = o.from;
                    }

                }

                if (o.from > o.to) o.from = o.to;
                if (o.to < o.from) o.to = o.from;

            }

            if (typeof o.step !== "number" || isNaN(o.step) || !o.step || o.step < 0) {
                o.step = 1;
            }

            from_before = o.from;

            if (typeof o.from_min === "number" && o.from < o.from_min) {
                o.from = o.from_min;
            }

            if (typeof o.from_max === "number" && o.from > o.from_max) {
                o.from = o.from_max;
            }

            if (typeof o.to_min === "number" && o.to < o.to_min) {
                o.to = o.to_min;
            }

            if (typeof o.to_max === "number" && o.to > o.to_max) {
                o.to = o.to_max;
            }

            // #928: the limits above run after the from/to order check, so from_min (raises from) or
            // to_max (lowers to) can leave from above to; from_max only lowers from and to_min only
            // raises to, so neither can. A from that a limit raised brings to up to it; otherwise
            // the to that to_max lowered brings from down to it, whether or not the limits moved the
            // other handle as well. The handle that moves must land inside min..max and its own limit
            // (to_max for to, from_min for from); the handle it meets must itself sit inside its own
            // opposite limit (from_min for from, to_min for to), which a handle whose limits
            // contradict each other does not. The crossed pair is left as it was only where the
            // limits leave no ordered pair (including such a handle) or the handle that would have to
            // move is fixed (a deliberate exclusion, as #885 never moves a fixed handle). A limit
            // that is not a number bounds nothing, so it never blocks the move.
            if (o.type !== "single" && o.from > o.to) {
                if (o.from > from_before) {
                    if (!o.to_fixed && o.from <= o.max && !(typeof o.to_max === "number" && o.from > o.to_max) &&
                            !(typeof o.from_min === "number" && o.from < o.from_min)) {
                        o.to = o.from;
                    }
                } else {
                    if (!o.from_fixed && o.to >= o.min && !(typeof o.from_min === "number" && o.to < o.from_min) &&
                            !(typeof o.to_min === "number" && o.to < o.to_min)) {
                        o.from = o.to;
                    }
                }
            }

            if (r) {
                if (r.min !== o.min) {
                    r.min = o.min;
                }

                if (r.max !== o.max) {
                    r.max = o.max;
                }

                if (r.from < r.min || r.from > r.max) {
                    r.from = o.from;
                }

                if (r.to < r.min || r.to > r.max) {
                    r.to = o.to;
                }
            }

            if (typeof o.min_interval !== "number" || isNaN(o.min_interval) || !o.min_interval || o.min_interval < 0) {
                o.min_interval = 0;
            }

            if (typeof o.max_interval !== "number" || isNaN(o.max_interval) || !o.max_interval || o.max_interval < 0) {
                o.max_interval = 0;
            }

            if (o.min_interval && o.min_interval > o.max - o.min) {
                o.min_interval = o.max - o.min;
            }

            if (o.max_interval && o.max_interval > o.max - o.min) {
                o.max_interval = o.max - o.min;
            }

            this.applyIntervals();
        },

        /**
         * #885: apply min_interval and max_interval to the pair validate() has
         * just clamped, as the per-handle limits are applied, so the starting
         * from/to and the pair update() leaves behind hold them the same way a
         * moved handle does. Double type only; in values mode the interval
         * counts entries, as it does in calc().
         *
         * One handle is preferred: at build time the to handle; on update() the
         * one the call changed, read from update_check (the pair update()
         * started from): from alone prefers from, and to alone, both or neither
         * prefer to. A handle fixed by from_fixed/to_fixed never moves, so the
         * other one is preferred; with both fixed nothing moves.
         *
         * fitIntervals() moves the preferred handle first and, when its own
         * limits stop it short, the other handle the rest of the way, each
         * inside min..max and its own from_min/from_max (to_min/to_max). When
         * neither handle can make room there, a per-handle limit (or a fixed
         * handle) and the interval cannot both hold (#894), and fitIntervals()
         * settles the pair again as if every free handle could use the whole
         * of min..max.
         *
         * The per-handle limits are then applied once more. calc()'s "base"
         * pass, which settles the pair a slider is built, updated or reset
         * with, clamps each handle to its own limits after validate(), so in
         * such a conflict the limit wins there and the interval stays broken
         * (a drag applies them the other way round). Clamping here too keeps
         * the options on the pair the slider draws and reports. Since
         * #888/#897 that pass also runs, without its drawing, for a slider
         * built, updated or reset while it is hidden. Outside a conflict this
         * clamp changes nothing, except where the step rounding carries a
         * handle across a per-handle limit that is off the scale.
         *
         * The moved value is rounded as a drag rounds it (convertToValue(): to
         * the step's decimals, or to scale points with step_from_min), so an
         * off-scale interval, an off-scale pair or step_from_min can leave the
         * interval off by less than a step, as a drag does. A min_interval
         * larger than max_interval is a self-contradictory setting; the two
         * checks run in turn and the later one wins, as they do on a drag.
         * #881: with the other handle on min or max, the min_interval moves
         * here are settled by fitEndInterval(), which steps aside in the
         * cases its JSDoc lists.
         */
        applyIntervals: function () {
            var o = this.options,
                move_from = false,
                pair;

            if (o.type === "single" || (!o.min_interval && !o.max_interval)) {
                return;
            }

            if (o.from_fixed && o.to_fixed) {
                return;
            }

            // update_check is empty at build time; update() fills it with the
            // pair it started from (a from of 0 included, hence typeof).
            if (typeof this.update_check.from === "number" &&
                this.update_check.from !== o.from && this.update_check.to === o.to) {
                move_from = true;
            }

            if (move_from ? o.from_fixed : o.to_fixed) {
                move_from = !move_from;
            }

            pair = this.fitIntervals(move_from, true) || this.fitIntervals(move_from, false);

            if (typeof o.from_min === "number" && pair.from < o.from_min) {
                pair.from = o.from_min;
            }

            if (typeof o.from_max === "number" && pair.from > o.from_max) {
                pair.from = o.from_max;
            }

            if (typeof o.to_min === "number" && pair.to < o.to_min) {
                pair.to = o.to_min;
            }

            if (typeof o.to_max === "number" && pair.to > o.to_max) {
                pair.to = o.to_max;
            }

            o.from = pair.from;
            o.to = pair.to;
        },

        /**
         * #885: settle options.from/to on min_interval, then max_interval, for
         * applyIntervals(), without writing them back.
         *
         * Each handle may move only inside its window: min..max, narrowed by
         * its own from_min/from_max (to_min/to_max) when own_limits is set; a
         * fixed handle's window is its own value. For each interval the pair
         * breaks, the preferred handle goes where calc() would put it for that
         * gap (checkMinInterval()/checkMaxInterval()): the other handle's value
         * plus or minus the interval, rounded onto the scale by
         * convertToPercent()/convertToValue() (and fitEndInterval(), #881). It
         * only ever moves toward the interval, so a pair that holds it up to
         * float noise, or an off-scale starting value already past that point,
         * is left exactly as given.
         * When that value lies outside the preferred handle's window, the
         * handle stops on the window's edge and the other handle goes the
         * interval away from that edge, rounded the same way, if its own
         * window reaches that far. If it does not, no handle can make room.
         * With own_limits the call then gives up and returns null, as it does
         * when a handle's own limits leave it no window at all; only a
         * min_interval above max_interval (min_yields) is left as it is
         * instead, because the max_interval check overrides it anyway --
         * unless that would leave the handles crossed (validate() leaves a
         * crossed pair only when no ordered pair fits inside the limits,
         * including a handle whose own limits contradict each other, or when
         * the handle that would have to move is fixed; see #928),
         * when the call gives up here too so the whole-range pass can uncross
         * them. Without own_limits every free handle has min..max, which
         * always holds the interval (validate() has lowered a wider one to
         * max - min): only a fixed other handle can stop a min_interval, and
         * that interval is then left as it is, and max_interval always moves
         * the preferred handle.
         *
         * @param move_from {Boolean} the from handle is the preferred one
         * @param own_limits {Boolean} narrow each window by the handle's own limits
         * @returns {Object|null} {from, to}; null only with own_limits, when no handle can make room
         */
        fitIntervals: function (move_from, own_limits) {
            var o = this.options,
                from = o.from,
                to = o.to,
                from_lo = o.min,
                from_hi = o.max,
                to_lo = o.min,
                to_hi = o.max,
                slack = 0,
                min_yields = !!o.max_interval && o.min_interval > o.max_interval,
                value;

            if (own_limits) {
                // Binary float noise (0.3 - 0.2 is 0.09999999999999998) must
                // not turn a window that reaches exactly far enough into one
                // that does not.
                slack = (o.max - o.min) * 1e-9;

                if (typeof o.from_min === "number" && o.from_min > from_lo) {
                    from_lo = o.from_min;
                }
                if (typeof o.from_max === "number" && o.from_max < from_hi) {
                    from_hi = o.from_max;
                }
                if (typeof o.to_min === "number" && o.to_min > to_lo) {
                    to_lo = o.to_min;
                }
                if (typeof o.to_max === "number" && o.to_max < to_hi) {
                    to_hi = o.to_max;
                }
            }

            if (o.from_fixed) {
                from_lo = from_hi = from;
            }

            if (o.to_fixed) {
                to_lo = to_hi = to;
            }

            // Limits that leave a handle no window at all (a from_min above
            // its from_max, or limits outside min..max) leave it no room to
            // offer either; validate()'s own clamps have placed it already.
            if (own_limits && (from_lo > from_hi || to_lo > to_hi)) {
                return null;
            }

            if (o.min_interval && to - from < o.min_interval) {
                if (move_from) {
                    if (to - o.min_interval >= from_lo - slack) {
                        value = this.convertToValue(this.fitEndInterval(this.convertToPercent(to - o.min_interval), to, "from"));
                        if (value < from) {
                            from = value;
                        }
                    } else if (from_lo + o.min_interval <= to_hi + slack) {
                        from = from_lo;
                        to = this.convertToValue(this.fitEndInterval(this.convertToPercent(from_lo + o.min_interval), from, "to"));
                    } else if (own_limits && (!min_yields || to < from)) {
                        return null;
                    }
                } else {
                    if (from + o.min_interval <= to_hi + slack) {
                        value = this.convertToValue(this.fitEndInterval(this.convertToPercent(from + o.min_interval), from, "to"));
                        if (value > to) {
                            to = value;
                        }
                    } else if (to_hi - o.min_interval >= from_lo - slack) {
                        to = to_hi;
                        from = this.convertToValue(this.fitEndInterval(this.convertToPercent(to_hi - o.min_interval), to, "from"));
                    } else if (own_limits && (!min_yields || to < from)) {
                        return null;
                    }
                }
            }

            if (o.max_interval && to - from > o.max_interval) {
                if (move_from) {
                    if (!own_limits || to - o.max_interval <= from_hi + slack) {
                        value = this.convertToValue(this.convertToPercent(to - o.max_interval));
                        if (value > from) {
                            from = value;
                        }
                    } else if (from_hi + o.max_interval >= to_lo - slack) {
                        from = from_hi;
                        to = this.convertToValue(this.convertToPercent(from_hi + o.max_interval));
                    } else {
                        return null;
                    }
                } else {
                    if (!own_limits || from + o.max_interval >= to_lo - slack) {
                        value = this.convertToValue(this.convertToPercent(from + o.max_interval));
                        if (value < to) {
                            to = value;
                        }
                    } else if (to_lo - o.max_interval <= from_hi + slack) {
                        to = to_lo;
                        from = this.convertToValue(this.convertToPercent(to_lo - o.max_interval));
                    } else {
                        return null;
                    }
                }
            }

            return {
                from: from,
                to: to
            };
        },

        decorate: function (num, original) {
            var decorated = "",
                o = this.options;

            if (o.min_prefix && (o.values.length ? num === o.p_values[o.min] : original === o.min)) {
                decorated += o.min_prefix;
            } else if (o.max_prefix && (o.values.length ? num === o.p_values[o.max] : original === o.max)) {
                decorated += o.max_prefix;
            }

            if (o.prefix) {
                decorated += o.prefix;
            }

            decorated += num;

            if (o.max_postfix) {
                if (o.values.length && num === o.p_values[o.max]) {
                    decorated += o.max_postfix;
                    // #884: a postfix that already opens with whitespace brings its own
                    // separator (e.g. postfix: " years"); only a postfix without leading
                    // whitespace needs the space decorate() inserts here.
                    if (o.postfix && !/^\s/.test(o.postfix)) {
                        decorated += " ";
                    }
                } else if (original === o.max) {
                    decorated += o.max_postfix;
                    // #884: same rule as above, for the numeric (non-values) branch.
                    if (o.postfix && !/^\s/.test(o.postfix)) {
                        decorated += " ";
                    }
                }
            }

            if (o.postfix) {
                decorated += o.postfix;
            }

            return decorated;
        },

        /**
         * Hands the validated from and its limits to result: result.from is
         * the starting value calc()'s "base" pass settles (update() and reset()
         * run it right after, through init(true)). from_percent, from_pretty
         * and from_value are not written here: calcResult() is their only
         * writer, so what onUpdate and the input receive comes from the one
         * pass that also places the handle (#888, #897).
         */
        updateFrom: function () {
            this.result.from = this.options.from;
            this.result.from_min = this.options.from_min;
            this.result.from_max = this.options.from_max;
        },

        /**
         * The to twin of updateFrom(): result.to and its limits only.
         */
        updateTo: function () {
            this.result.to = this.options.to;
            this.result.to_min = this.options.to_min;
            this.result.to_max = this.options.to_max;
        },

        updateResult: function () {
            this.result.min = this.options.min;
            this.result.max = this.options.max;
            this.updateFrom();
            this.updateTo();
        },


        // =============================================================================================================
        // Grid

        /**
         * The grid's big ticks, as appendGrid() renders them (#906): for each tick its position (`left`,
         * percent of the grid), the value it names (the entry index in values mode), how many small ticks go
         * before it (`small`) and the position those small ticks are measured from (`prev`), plus the rule
         * that chose them.
         *
         * Terms: step index m stands for the handle position m * p_step and for the value the handle reports
         * there, _gridValueAt(m). s_last is the last step index inside the value range. The scale is the
         * values at 0 .. s_last, plus max; max is off the scale when the value at s_last is not max. A tick's
         * resting position is convertToPercent(value), where the handle stands on that value. t is grid_num
         * capped at 50, and a unit is 100 / t percent. Positions compare with a 1e-9 tolerance, and a tick
         * naming max sits at exactly 100%. The scale is never built: the rules evaluate a few step indices
         * next to each tick, at most 808 convertToValue() calls per build, however many steps the range holds
         * (with a negative min that has more decimals than the step, each call converts up to three step
         * positions more, #958).
         *
         * The first rule that applies chooses the ticks:
         *   0: a zero range (min equal to max): one tick at 0% naming min.
         *   "even": more than 2^53 steps, or p_step rounded to 0: the scale cannot be evaluated, so the even
         *      split into grid_num units stays, unchecked.
         *   1: the even split into grid_num units (grid_snap: one unit per step), at most 50 units, is kept
         *      when every tick names a distinct scale value within 1% of the track of its resting position.
         *   3: t at least s_last: one tick per step; max off the scale replaces the last tick when the
         *      remainder is under half a step, otherwise it follows as a tail tick (always a tail when s_last
         *      is 0, a step wider than the range).
         *   4: every even-split tick within a tenth of a unit of a scale point: t units, the first tick on min
         *      and the last on max, each interior tick on its nearest scale point, or on a rounder one (more
         *      trailing zeros) within one step and 1% of the track.
         *   5: n units, n the divisor of s_last nearest t between max(2, ceil(t / 2)) and min(2t, 50), ties
         *      going to more units; when none qualifies, k = max(round(s_last / t), ceil(s_last / 50)) steps
         *      per unit, with a remainder under k / 2 folded into the previous unit. Max off the scale
         *      replaces the last tick when the remainder is under half a unit, otherwise it is a tail tick.
         *   2: grid_snap (the branch also checks values mode, but rule 1 above already keeps every
         *      values-mode grid, so that check is never reached): one tick per step up to 50 steps; past
         *      that, k steps per unit, k the first divisor of s_last between c and 2c (c = ceil(s_last / 50),
         *      or ceil(s_last / 49) when max is off the scale), else k = c with a remainder under k / 2
         *      folded into the previous unit. Max off the scale is a tail tick.
         * In every rule a tail that would make a 51st unit replaces the last regular tick instead, and a tick
         * naming the same value as the tick before it is dropped.
         * @returns {{rule: (number|string), ticks: Array}}
         */
        calcGridTicks: function () {
            var o = this.options,
                even, info, s_last, t, rem, n, k;

            // Rule 0.
            if (o.max === o.min) {
                return { rule: 0, ticks: [{ left: 0, value: o.min, small: 0, prev: 0 }] };
            }

            even = this._gridTicksEven();

            // The "even" guard: more than 2^53 steps, or p_step rounded to 0.
            if (!(this.coords.p_step > 0) || 100 / this.coords.p_step > 9007199254740991) {
                return { rule: "even", ticks: even };
            }

            info = this._gridScaleInfo();
            s_last = info.s_last;

            // Rule 1.
            if (this._gridIsTruthful(even, info)) {
                return { rule: 1, ticks: even };
            }

            // Rule 2.
            if (o.values.length || o.grid_snap) {
                k = s_last <= 50 ? 1 : this._gridStrideStep(s_last, info.max_off ? 49 : 50);
                return { rule: 2, ticks: this._gridTicksFrom(info, this._gridStride(s_last, k), k, "tail") };
            }

            t = Math.min(o.grid_num, 50);
            rem = o.max - this._gridValueAt(s_last);

            // Rule 3.
            if (t >= s_last) {
                return {
                    rule: 3,
                    ticks: this._gridTicksFrom(info, this._gridStride(s_last, 1), 1, rem < o.step / 2 ? "replace" : "tail")
                };
            }

            // Rule 4.
            if (even.length === t + 1 && this._gridCanSnap(even, info, t)) {
                return { rule: 4, ticks: this._gridSnap(even, info, t) };
            }

            // Rule 5.
            n = this._gridPickUnits(s_last, t);
            k = n ? s_last / n : Math.max(Math.round(s_last / t), Math.ceil(s_last / 50));
            return {
                rule: 5,
                ticks: this._gridTicksFrom(info, this._gridStride(s_last, k), k, rem < k * o.step / 2 ? "replace" : "tail")
            };
        },

        /**
         * #906: the last step index inside the value range (s_last) and whether max is off the step scale,
         * decided from the converted value. Constant time: the scale itself is never built.
         * @returns {{s_last: number, max_off: boolean}}
         */
        _gridScaleInfo: function () {
            var p = this.coords.p_step,
                limit = 100 * (1 + 1e-9),
                s_last = Math.floor(100 / p),
                i;

            // Math.floor already lands within a step of the answer. The loops are bounded because past 2^53
            // steps s_last + 1 === s_last (calcGridTicks() does not call this then).
            for (i = 0; i < 3 && (s_last + 1) * p <= limit; i++) s_last++;
            for (i = 0; i < 3 && s_last > 0 && s_last * p > limit; i++) s_last--;

            return { s_last: s_last, max_off: this._gridValueAt(s_last) !== this.options.max };
        },

        /**
         * #906: the value the handle reports at step index m.
         * @param {number} m
         * @returns {number}
         */
        _gridValueAt: function (m) {
            return this.convertToValue(this.calcWithStep(m * this.coords.p_step));
        },

        /**
         * #906: whether v is a value the handle can rest on: max, or the value at a step index next to v's
         * position. The offsets are tried nearest first (0, -1, +1, -2, +2), so a value on its own index costs
         * one conversion. The loop runs over offsets, not indexes, because past 2^53 m + 1 === m.
         * @param {number} v
         * @param {{s_last: number}} info
         * @returns {boolean}
         */
        _gridOnScale: function (v, info) {
            var offsets = [0, -1, 1, -2, 2],
                m0, m, j;

            if (v === this.options.max) return true;
            m0 = Math.round(this.convertToPercent(v) / this.coords.p_step);
            for (j = 0; j < offsets.length; j++) {
                m = m0 + offsets[j];
                if (m >= 0 && m <= info.s_last && this._gridValueAt(m) === v) return true;
            }
            return false;
        },

        /**
         * #906 rule 1's test: every tick names a scale value, no two ticks name the same value, and every tick
         * is within 1% of the track of its value's resting position. The duplicate check is defensive: two
         * neighbouring ticks are a unit (2% of the track or more) apart, so two that name one value fail the
         * 1% check as well.
         * @param {Array} ticks
         * @param {{s_last: number}} info
         * @returns {boolean}
         */
        _gridIsTruthful: function (ticks, info) {
            var i, v;

            for (i = 0; i < ticks.length; i++) {
                v = ticks[i].value;
                if (i && v === ticks[i - 1].value) return false;
                if (!this._gridOnScale(v, info)) return false;
                if (Math.abs(ticks[i].left - this.convertToPercent(v)) > 1 + 1e-9) return false;
            }
            return true;
        },

        /**
         * #906: step indexes 0, k, 2k, ..., s_last; a remainder shorter than k / 2 is folded into the previous
         * unit, a longer one becomes a unit of its own.
         * @param {number} s_last
         * @param {number} k steps per unit
         * @returns {Array}
         */
        _gridStride: function (s_last, k) {
            var q = Math.floor(s_last / k),
                r = s_last - q * k,
                idx = [],
                j;

            if (r === 0) {
                for (j = 0; j <= q; j++) idx.push(j * k);
            } else if (r < k / 2) {
                for (j = 0; j < q; j++) idx.push(j * k);
                idx.push(s_last);
            } else {
                for (j = 0; j <= q; j++) idx.push(j * k);
                idx.push(s_last);
            }
            return idx;
        },

        /**
         * #906: ticks at the given step indexes, each at its resting position. When max is off the scale it
         * replaces the last tick ("replace") or follows it as a tail tick ("tail"); a tail after 50 regular
         * units would make a 51st, so it replaces instead. A unit of u steps, where a regular unit has k, gets
         * min(small_max, round(small_max * u / k)) small ticks: a short tail gets fewer. A tick naming the same
         * value as the one before it is dropped.
         * @param {{s_last: number, max_off: boolean}} info
         * @param {Array} idx step indexes
         * @param {number} k steps in a regular unit
         * @param {string} max_mode "replace" or "tail"
         * @returns {Array} [{left, value, small, prev}]
         */
        _gridTicksFrom: function (info, idx, k, max_mode) {
            var o = this.options,
                pts = [],
                ticks = [],
                i, left, small_max;

            for (i = 0; i < idx.length; i++) {
                pts.push({ value: this._gridValueAt(idx[i]), steps: idx[i] });
            }
            if (max_mode === "tail" && idx.length > 50) {
                max_mode = "replace";
            }
            if (info.max_off) {
                // A lone tick (s_last 0: a step wider than the range) is min itself and is never replaced.
                if (max_mode === "replace" && idx.length > 1) {
                    pts[pts.length - 1] = { value: o.max, steps: pts[pts.length - 1].steps };
                } else {
                    pts.push({ value: o.max, steps: idx[idx.length - 1] + (o.max - pts[pts.length - 1].value) / o.step });
                }
            }

            small_max = this._gridSmallMax(pts.length - 1);
            for (i = 0; i < pts.length; i++) {
                if (ticks.length && ticks[ticks.length - 1].value === pts[i].value) continue;
                left = pts[i].value === o.max ? 100 : this.convertToPercent(pts[i].value);
                if (left > 100) left = 100;
                ticks.push({
                    left: left,
                    value: pts[i].value,
                    small: i ? Math.min(small_max, Math.round(small_max * (pts[i].steps - pts[i - 1].steps) / k)) : small_max,
                    prev: ticks.length ? ticks[ticks.length - 1].left : 0
                });
            }
            return ticks;
        },

        /**
         * #906 rule 5's unit count: the divisor of s_last nearest t between max(2, ceil(t / 2)) (ceil(t / 2)
         * when s_last is 1) and min(2t, 50), ties going to more units; 0 when none qualifies. At most 50 tries.
         * @param {number} s_last
         * @param {number} t
         * @returns {number}
         */
        _gridPickUnits: function (s_last, t) {
            var lo = s_last >= 2 ? Math.max(2, Math.ceil(t / 2)) : Math.ceil(t / 2),
                hi = Math.min(2 * t, 50),
                best = 0,
                n;

            for (n = lo; n <= hi; n++) {
                if (s_last % n !== 0) continue;
                if (!best || Math.abs(n - t) < Math.abs(best - t) || (Math.abs(n - t) === Math.abs(best - t) && n > best)) {
                    best = n;
                }
            }
            return best;
        },

        /**
         * #906 rule 2's steps per unit past 50 steps: the first divisor of s_last between c and 2c
         * (c = ceil(s_last / cap)), found by trying unit counts n = s_last / d, at most about 50 of them;
         * c itself when none divides.
         * @param {number} s_last
         * @param {number} cap 50, or 49 when a tail tick must still fit
         * @returns {number}
         */
        _gridStrideStep: function (s_last, cap) {
            var c = Math.ceil(s_last / cap),
                n;

            for (n = Math.floor(s_last / c); n >= Math.ceil(s_last / (2 * c)); n--) {
                if (n > 0 && s_last % n === 0) return s_last / n;
            }
            return c;
        },

        /**
         * #906: the scale points next to a grid position: the step indexes within 2 of it, plus max when max
         * is off the scale, each with its resting position (capped at 100).
         * @param {number} left percent
         * @param {{s_last: number, max_off: boolean}} info
         * @returns {Array} [{value, rest}]
         */
        _gridNearPoints: function (left, info) {
            var m0 = Math.round(left / this.coords.p_step),
                out = [],
                m, v, r, j;

            for (j = -2; j <= 2; j++) {
                m = m0 + j;
                if (m < 0 || m > info.s_last) continue;
                v = this._gridValueAt(m);
                r = this.convertToPercent(v);
                out.push({ value: v, rest: r > 100 ? 100 : r });
            }
            if (info.max_off) {
                out.push({ value: this.options.max, rest: 100 });
            }
            return out;
        },

        /**
         * #906 rule 4's condition: every even-split tick within a tenth of a unit of a scale point.
         * @param {Array} ticks the even split
         * @param {{s_last: number, max_off: boolean}} info
         * @param {number} t
         * @returns {boolean}
         */
        _gridCanSnap: function (ticks, info, t) {
            var unit = 100 / t,
                i, j, pts, best;

            for (i = 0; i < ticks.length; i++) {
                pts = this._gridNearPoints(ticks[i].left, info);
                best = Number.POSITIVE_INFINITY;
                for (j = 0; j < pts.length; j++) {
                    best = Math.min(best, Math.abs(pts[j].rest - ticks[i].left));
                }
                if (best > unit / 10 + 1e-9) return false;
            }
            return true;
        },

        /**
         * #906 rule 4: t units; the first tick on min and the last on max; each interior tick on its nearest
         * scale point, or on a rounder one within one step and 1% of the track of the even-split tick. Every
         * unit gets small_max small ticks. _gridCanSnap() has already found a candidate for every tick.
         * @param {Array} ticks the even split
         * @param {{s_last: number, max_off: boolean}} info
         * @param {number} t
         * @returns {Array} [{left, value, small, prev}]
         */
        _gridSnap: function (ticks, info, t) {
            var o = this.options,
                unit = 100 / t,
                small_max = this._gridSmallMax(t),
                out = [],
                i, j, d, pts, near, round, cand, v, left;

            for (i = 0; i < ticks.length; i++) {
                if (i === 0) {
                    v = o.min;
                } else if (i === ticks.length - 1) {
                    v = o.max;
                } else {
                    pts = this._gridNearPoints(ticks[i].left, info);
                    near = null;
                    round = null;
                    for (j = 0; j < pts.length; j++) {
                        d = Math.abs(pts[j].rest - ticks[i].left);
                        if (d > unit / 10 + 1e-9) continue;
                        cand = { x: pts[j].value, d: d, r: this._gridRoundness(pts[j].value) };
                        if (!near || cand.d < near.d || (cand.d === near.d && cand.x < near.x)) {
                            near = cand;
                        }
                        if (d <= 1 + 1e-9 && d <= this.coords.p_step + 1e-9 && (!round || cand.r > round.r ||
                            (cand.r === round.r && (cand.d < round.d || (cand.d === round.d && cand.x < round.x))))) {
                            round = cand;
                        }
                    }
                    v = round && round.r > near.r ? round.x : near.x;
                }
                if (out.length && out[out.length - 1].value === v) continue;
                left = v === o.max ? 100 : this.convertToPercent(v);
                if (left > 100) left = 100;
                out.push({ left: left, value: v, small: small_max, prev: out.length ? out[out.length - 1].left : 0 });
            }
            return out;
        },

        /**
         * #906: how round a number is, the largest k in -20..20 with |x| a whole multiple of 10^k (Infinity for
         * 0, -21 when none): rule 4 prefers a rounder scale point.
         * @param {number} x
         * @returns {number}
         */
        _gridRoundness: function (x) {
            var a = Math.abs(x),
                k, q, r;

            if (a === 0) return Number.POSITIVE_INFINITY;
            for (k = 20; k >= -20; k--) {
                q = a / Math.pow(10, k);
                r = Math.round(q);
                if (r !== 0 && Math.abs(q - r) < 1e-9 * Math.max(1, q)) return k;
            }
            return -21;
        },

        /**
         * The even split into grid_num units (grid_snap: one unit per step), at most 50 units.
         * @returns {Array} [{left, value, small, prev}]
         */
        _gridTicksEven: function () {
            var o = this.options,
                big_num = o.grid_num,
                big_p, big_w, i,
                small_max,
                ticks = [];

            if (o.grid_snap) {
                big_num = (o.max - o.min) / o.step;
                // #906: 2.7 / 0.3 is 9.000000000000002 in binary floats; a count within 1e-9 of a whole
                // number is that whole number -- but only a whole number of at least 1. A range far
                // smaller than one step (e.g. max - min 1e-10 with step 1) rounds to 0, which must stay
                // fractional so the even split below still draws the two edge ticks (0% and 100%) instead
                // of dividing by a zero unit count and printing a single "NaN" tick.
                if (Math.round(big_num) >= 1 && Math.abs(big_num - Math.round(big_num)) <= 1e-9 * Math.max(1, big_num)) {
                    big_num = Math.round(big_num);
                }
            }

            if (big_num > 50) big_num = 50;
            big_p = this.toFixed(100 / big_num);
            small_max = this._gridSmallMax(big_num);

            for (i = 0; i < big_num + 1; i++) {
                big_w = this.toFixed(big_p * i);
                if (big_w > 100) {
                    big_w = 100;
                }
                ticks.push({ left: big_w, value: this.convertToValue(big_w), small: small_max, prev: big_p * (i - 1) });
            }

            return ticks;
        },

        /**
         * How many small ticks go between two big ticks on a grid of this many units: 4, fewer as the units
         * multiply, none past 28 units.
         * @param {number} units
         * @returns {number}
         */
        _gridSmallMax: function (units) {
            var small_max = 4;

            if (units > 4) small_max = 3;
            if (units > 7) small_max = 2;
            if (units > 14) small_max = 1;
            if (units > 28) small_max = 0;

            return small_max;
        },

        appendGrid: function () {
            if (!this.options.grid) {
                return;
            }

            var o = this.options,
                i, z,

                r,
                big_w = 0,

                small_p,
                small_w = 0,

                result,
                pols = [],
                lefts = [],
                texts = [],
                kept = 0,
                html = '';

            this.grid_formatter_warned = false;

            this.calcGridMargin();

            r = this.calcGridTicks();

            for (i = 0; i < r.ticks.length; i++) {
                big_w = r.ticks[i].left;
                this.coords.big[i] = big_w;
                pols[i] = '';

                small_p = (big_w - r.ticks[i].prev) / (r.ticks[i].small + 1);

                for (z = 1; z <= r.ticks[i].small; z++) {
                    if (big_w === 0) {
                        break;
                    }

                    small_w = this.toFixed(big_w - (small_p * z));

                    pols[i] += '<span class="irs-grid-pol small" style="left: ' + small_w + '%"></span>';
                }

                pols[i] += '<span class="irs-grid-pol" style="left: ' + big_w + '%"></span>';

                result = r.ticks[i].value;
                if (o.values.length) {
                    result = o.p_values[result];
                } else {
                    result = this._prettifyGrid(result);
                }

                lefts[i] = big_w;
                texts[i] = String(result);
            }
            this.coords.big_num = r.ticks.length;

            // #772: equal neighbouring labels are shown once. Since #906 no two
            // ticks name the same value, so a repeat comes from a custom
            // prettify_grid that maps two values to one text; the labels are
            // compared as strings for that reason. The first tick always keeps
            // its label, and the last tick (exactly max) keeps its own rather
            // than an earlier twin, unless every label is equal (a prettify_grid
            // that maps every value to one text), where only the first stays.
            // Values mode is exempt: each tick is a real values entry, so a
            // duplicate entry or a merging prettify is the user's own data.
            if (!o.values.length) {
                for (i = 1; i < texts.length; i++) {
                    if (texts[i] === texts[kept]) {
                        if (i === texts.length - 1 && kept !== 0) {
                            // the last tick is exactly max: it wins over its twin
                            texts[kept] = "";
                            kept = i;
                        } else {
                            texts[i] = "";
                        }
                    } else {
                        kept = i;
                    }
                }
            }

            for (i = 0; i < texts.length; i++) {
                html += pols[i] + '<span class="irs-grid-text js-grid-text-' + i + '" style="left: ' + lefts[i] + '%">' + texts[i] + '</span>';
            }



            this.$cache.cont.addClass("irs-with-grid");
            this.$cache.grid.html(html);
            this.cacheGridLabels();
        },

        cacheGridLabels: function () {
            var $label, i,
                num = this.coords.big_num;

            for (i = 0; i < num; i++) {
                $label = this.$cache.grid.find(".js-grid-text-" + i);
                this.$cache.grid_labels.push($label);
            }

            this.calcGridLabels();
        },

        calcGridLabels: function () {
            var i, label, start = [], finish = [],
                num = this.coords.big_num,
                first = -1,
                last = -1,
                // #906: the box the labels' CSS percentages resolve against is the grid element, which
                // calcGridMargin() makes (100 - p_handle)% of the slider wide when grid_margin is on. Label
                // widths, starts, finishes and the force_edges bounds are all measured in it.
                grid_w = this.options.grid_margin ? this.coords.w_rs * (100 - this.coords.p_handle) / 100 : this.coords.w_rs,
                edge;

            // Not laid out (a hidden container on jQuery 3.3 or later), or a track narrower than a handle: the
            // relayout after the reveal or the resize runs this again.
            if (!(grid_w > 0)) {
                return;
            }
            edge = this.options.grid_margin ? this.coords.grid_gap * this.coords.w_rs / grid_w : 0;

            for (i = 0; i < num; i++) {
                this.coords.big_w[i] = this.$cache.grid_labels[i].outerWidth(false);
                this.coords.big_p[i] = this.toFixed(this.coords.big_w[i] / grid_w * 100);
                this.coords.big_x[i] = this.toFixed(this.coords.big_p[i] / 2);
                // #906: a label with no text is empty, even when it holds markup.
                this.coords.big_empty[i] = this.$cache.grid_labels[i].text() === "";

                start[i] = this.toFixed(this.coords.big[i] - this.coords.big_x[i]);
                finish[i] = this.toFixed(start[i] + this.coords.big_p[i]);

                if (!this.coords.big_empty[i]) {
                    if (first < 0) first = i;
                    last = i;
                }
            }

            // force_edges keeps the first and last non-empty labels inside the container, before the sweep
            // judges them where they are drawn.
            if (this.options.force_edges && first >= 0) {
                if (start[first] < -edge) {
                    start[first] = -edge;
                    finish[first] = this.toFixed(start[first] + this.coords.big_p[first]);

                    this.coords.big_x[first] = this.toFixed(this.coords.big[first] + edge);
                }

                if (finish[last] > 100 + edge) {
                    finish[last] = 100 + edge;
                    start[last] = this.toFixed(finish[last] - this.coords.big_p[last]);

                    this.coords.big_x[last] = this.toFixed(this.coords.big[last] - start[last]);
                }
            }

            this.calcGridCollision(start, finish);

            for (i = 0; i < num; i++) {
                label = this.$cache.grid_labels[i][0];

                if (this.coords.big_x[i] !== Number.POSITIVE_INFINITY) {
                    label.style.marginLeft = -this.coords.big_x[i] + "%";
                }
            }
        },

        /**
         * #906: one left-to-right sweep over the grid labels. The first non-empty label is always shown; the
         * last is shown unless it collides with the first; any other label is shown only if it clears the
         * last shown label to its left and, when the last label is shown, the last label too. "Clears" means
         * it finishes at or before the other starts. Empty labels take no part. Every label is written on
         * every pass: "hidden", or "" for a shown one, which clears an earlier "hidden" without an inline
         * "visible" that would override a site stylesheet hiding a grid label.
         * @param {Array} start label starts, percent of the grid box
         * @param {Array} finish label ends, percent of the grid box
         */
        calcGridCollision: function (start, finish) {
            var i, prev,
                num = this.coords.big_num,
                empty = this.coords.big_empty,
                show = [],
                first = -1,
                last = -1;

            // The same first/last scan as calcGridLabels(): the sweep reads nothing but its arguments and
            // coords, so it stands on its own.
            for (i = 0; i < num; i++) {
                show[i] = false;
                if (!empty[i]) {
                    if (first < 0) first = i;
                    last = i;
                }
            }

            if (first >= 0) {
                show[first] = true;
                if (last !== first && finish[first] <= start[last]) {
                    show[last] = true;
                }

                prev = first;
                for (i = first + 1; i < last; i++) {
                    if (empty[i]) continue;
                    if (finish[prev] <= start[i] && (!show[last] || finish[i] <= start[last])) {
                        show[i] = true;
                        prev = i;
                    }
                }
            }

            for (i = 0; i < num; i++) {
                this.$cache.grid_labels[i][0].style.visibility = show[i] ? "" : "hidden";
            }
        },

        calcGridMargin: function () {
            if (!this.options.grid_margin) {
                return;
            }

            this.coords.w_rs = this.$cache.rs.outerWidth(false);
            if (!this.coords.w_rs) {
                return;
            }

            if (this.options.type === "single") {
                this.coords.w_handle = this.$cache.s_single.outerWidth(false);
            } else {
                this.coords.w_handle = this.$cache.s_from.outerWidth(false);
            }
            this.coords.p_handle = this.toFixed(this.coords.w_handle  / this.coords.w_rs * 100);
            this.coords.grid_gap = this.toFixed((this.coords.p_handle / 2) - 0.1);

            this.$cache.grid[0].style.width = this.toFixed(100 - this.coords.p_handle) + "%";
            this.$cache.grid[0].style.left = this.coords.grid_gap + "%";
        },



        // =============================================================================================================
        // Public methods

        update: function (options) {
            if (!this.input) {
                return;
            }

            this.is_update = true;

            // #969: a press on the bar of a drag_interval slider has raised
            // min_interval to the interval's width (setTempMinInterval()).
            // Put the slider's own setting back before the merge below, so
            // an option given here is merged and validated against the real
            // setting and is not overwritten at the release. A no-op when no
            // press is held.
            this.restoreOriginalMinInterval();

            this.options.from = this.result.from;
            this.options.to = this.result.to;
            this.update_check.from = this.result.from;
            this.update_check.to = this.result.to;

            this.options = $.extend(this.options, options);
            this.validate();
            this.updateResult(options);

            this.toggleInput();
            this.remove();
            this.init(true);
        },

        reset: function () {
            if (!this.input) {
                return;
            }

            this.updateResult();
            this.update();
        },

        destroy: function () {
            if (!this.input) {
                return;
            }

            this.toggleInput();
            // #919: hand the input back its own tab order and readonly state,
            // each only while the plugin's own last write is still in place:
            // a tabindex or readonly the page changed since then is the
            // page's. toggleInput() above no longer touches the tabindex on
            // the way out (see there), so this reads what the page left.
            if (readTabindexAttr(this.$cache.input[0]) === "-1") {
                if (this.input_tabindex === null) {
                    this.$cache.input.removeAttr("tabindex");
                } else {
                    this.$cache.input.attr("tabindex", this.input_tabindex);
                }
            }
            if (this.$cache.input[0].readOnly === true) {
                this.$cache.input[0].readOnly = this.input_readonly;
            }
            // #886: hand the input back enabled or disabled as it was before
            // the slider was built, but only while the plugin's own last
            // write (disabled exactly when disable is on) is still in place:
            // a disabled state the page set itself since then is the page's.
            // The order matters: this reads this.options, which destroy()
            // nulls last; nulling it before this line would throw here.
            if (this.$cache.input[0].disabled === !!this.options.disable) {
                this.$cache.input[0].disabled = this.input_disabled;
            }
            // #911: writeToInput() keeps from and to in the input's jQuery
            // data, and the constructor reads that data the way it reads
            // data-from and data-to, so a slider built on this input later
            // would start on them. With the entries gone, .data() reads a
            // real data-from or data-to attribute again.
            this.$cache.input.removeData("from");
            this.$cache.input.removeData("to");
            $.data(this.input, "ionRangeSlider", null);

            // #969: remove() drops the release listeners next, so the drag
            // ends here.
            this.endDrag();
            this.remove();
            this.input = null;
            this.options = null;
        }
    };

    $.fn.ionRangeSlider = function (options) {
        return this.each(function() {
            if (!$.data(this, "ionRangeSlider")) {
                $.data(this, "ionRangeSlider", new IonRangeSlider(this, options, plugin_count++));
            }
        });
    };



    // =================================================================================================================
    // http://paulirish.com/2011/requestanimationframe-for-smart-animating/
    // http://my.opera.com/emoller/blog/2011/12/20/requestanimationframe-for-smart-er-animating

    // requestAnimationFrame polyfill by Erik Möller. fixes from Paul Irish and Tino Zijdel

    // MIT license

    (function() {
        var lastTime = 0;
        var vendors = ['ms', 'moz', 'webkit', 'o'];
        for(var x = 0; x < vendors.length && !window.requestAnimationFrame; ++x) {
            window.requestAnimationFrame = window[vendors[x]+'RequestAnimationFrame'];
            window.cancelAnimationFrame = window[vendors[x]+'CancelAnimationFrame']
                || window[vendors[x]+'CancelRequestAnimationFrame'];
        }

        if (!window.requestAnimationFrame)
            window.requestAnimationFrame = function(callback, element) {
                var currTime = new Date().getTime();
                var timeToCall = Math.max(0, 16 - (currTime - lastTime));
                var id = window.setTimeout(function() { callback(currTime + timeToCall); },
                    timeToCall);
                lastTime = currTime + timeToCall;
                return id;
            };

        if (!window.cancelAnimationFrame)
            window.cancelAnimationFrame = function(id) {
                clearTimeout(id);
            };
    }());

}));
