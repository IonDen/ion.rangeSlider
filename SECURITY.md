# Security policy

## Supported versions

Security fixes go into the newest 2.x release. Older versions do not get separate patches, so the way to get a fix is to update. The [update history](https://github.com/IonDen/ion.rangeSlider/blob/master/history.md) lists what changed in each release.

## Reporting a vulnerability

Please do not open a public issue. Use the private form instead: [Report a vulnerability](https://github.com/IonDen/ion.rangeSlider/security/advisories/new). You need a GitHub account. The report stays private while the maintainer works on it.

It helps to include:

* the versions of Ion.RangeSlider and jQuery, and the browser
* the smallest page or set of options that shows the problem
* what an attacker could do with it

## Label text is HTML

The slider writes label text and class names into the page as HTML and does not escape them. This applies to `prefix`, `postfix`, `min_prefix`, `max_prefix`, `max_postfix`, `values`, `values_separator`, `prettify_separator`, `skin`, `extra_classes` and whatever `prettify`, `prettify_grid` or `prettify_min_max` returns, also when they are set through `data-*` attributes. Pages use this on purpose, for example to put an icon in a label.

So if any of that text comes from a visitor or another source you do not control, escape it before you pass it to the slider. Text that goes into a `data-*` attribute has to be escaped twice, first as HTML and then for the attribute, because the browser decodes the attribute before the slider reads it.

Markup that runs because a page passed it in one of these options is not a vulnerability in the plugin. Markup or code that gets in any other way is, and a report about it is welcome.

## jQuery and development tools

jQuery is the only thing the plugin needs, and your project chooses its version. Please report problems in jQuery to the [jQuery project](https://github.com/jquery/jquery/security). The old jQuery versions that the tests use are development files and are not installed with the package.
