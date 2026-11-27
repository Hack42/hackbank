(function(window, document) {
  var library;
  var units=new Intl.NumberFormat();
  var euros=new Intl.NumberFormat(undefined,{style:'currency',currency:'EUR'});
  var wholeEuros=new Intl.NumberFormat(undefined,{style:'currency',currency:'EUR',maximumFractionDigits:0});
  var monthFormat=new Intl.DateTimeFormat(undefined,{month:'short',year:'numeric',timeZone:'UTC'});
  var unitsName='Units sold';
  var revenueName='Revenue';
  var accountsName='Buying accounts';

  function monthLabel(month) {
    return monthFormat.format(new Date(month+'-01T00:00:00Z'));
  }

  function loadLibrary() {
    if(window.echarts) return Promise.resolve(window.echarts);
    if(!library) {
      library=new Promise(function(resolve,reject) {
        var script=document.createElement('script');
        script.src='vendor/echarts/echarts-6.1.0.min.js';
        script.onload=function() {
          if(window.echarts) resolve(window.echarts);
          else reject(new Error('Chart library unavailable'));
        };
        script.onerror=function() { script.remove(); reject(new Error('Chart library unavailable')); };
        document.head.appendChild(script);
      }).catch(function(error) { library=null; throw error; });
    }
    return library;
  }

  function chartOptions(rows, colors, start) {
    function pointLabels(color, format, placement) {
      return {
        showAllSymbol:true,
        label:{show:true,position:'top',color:color,fontSize:11,fontWeight:700,
          textBorderColor:colors.background,textBorderWidth:2,
          formatter:function(point) { return point.value == null ? '' : format.format(point.value); },
          ...placement},
        labelLayout:{hideOverlap:true},
      };
    }

    var range={xAxisIndex:0,startValue:start,endValue:rows.length-1,throttle:80};
    var zoom=rows.length > 1 ? [
      Object.assign({id:'months',type:'slider',height:40,bottom:12,handleSize:'100%',brushSelect:false,
        handleIcon:'path://M4 0h8q4 0 4 4v26q0 4-4 4H4q-4 0-4-4V4q0-4 4-4Z',
        textStyle:{color:colors.ink},borderColor:colors.line,backgroundColor:colors.background,
        fillerColor:colors.selection,handleStyle:{color:colors.units},moveHandleSize:10},range),
      Object.assign({id:'gesture',type:'inside',zoomOnMouseWheel:'ctrl',moveOnMouseWheel:false},range),
    ] : [];
    return {
      animation:!window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration:340,
      animationDurationUpdate:160,
      backgroundColor:colors.background,
      color:[colors.units,colors.revenue,colors.accounts],
      textStyle:{color:colors.ink,fontFamily:'system-ui, sans-serif',fontSize:12},
      aria:{enabled:true,label:{enabled:true,description:'Line chart of units sold, distinct buying accounts and revenue by month. The monthly data table lists the values.'}},
      grid:{left:56,right:66,top:36,bottom:zoom.length ? 86 : 39},
      legend:{show:false,selected:{[unitsName]:true,[revenueName]:true,[accountsName]:true}},
      tooltip:{trigger:'axis',triggerOn:'mousemove|click',renderMode:'richText',confine:true,
        backgroundColor:colors.background,borderColor:colors.line,textStyle:{color:colors.ink,fontSize:14},
        axisPointer:{type:'cross',label:{backgroundColor:colors.pointer}},
        formatter:function(points) {
          if(!Array.isArray(points) || !points.length) return '';
          return [points[0].name].concat(points.map(function(point) {
            var format=point.seriesName === revenueName ? euros : units;
            return point.seriesName+'  '+(point.value == null ? '—' : format.format(point.value));
          })).join('\n');
        }},
      xAxis:{type:'category',boundaryGap:rows.length === 1,data:rows.map(function(row) { return monthLabel(row.month); }),
        axisLabel:{color:colors.ink,hideOverlap:true},axisLine:{lineStyle:{color:colors.line}}},
      yAxis:[
        {type:'value',name:'Unit Count',min:0,minInterval:1,splitNumber:4,nameLocation:'end',nameGap:24,boundaryGap:[0,'20%'],
          nameTextStyle:{color:colors.ink},axisLabel:{color:colors.ink,formatter:function(value) { return units.format(value); }},
          splitLine:{lineStyle:{color:colors.line}}},
        {type:'value',name:'EUR',min:0,splitNumber:4,nameLocation:'end',boundaryGap:[0,'20%'],
          nameTextStyle:{color:colors.revenue},axisLabel:{color:colors.revenue,formatter:'€{value}'},splitLine:{show:false}},
      ],
      dataZoom:zoom,
      series:[
        {id:'units',name:unitsName,type:'line',symbol:'circle',symbolSize:8,lineStyle:{width:3},
          ...pointLabels(colors.units,units,{distance:22,align:'right',offset:[-9,0]}),
          areaStyle:{opacity:.14},data:rows.map(function(row) { return row.units; })},
        {id:'revenue',name:revenueName,type:'line',symbol:'diamond',symbolSize:9,lineStyle:{width:3,type:'dashed'},
          ...pointLabels(colors.revenue,wholeEuros,{distance:40,align:'left',offset:[9,0]}),
          yAxisIndex:1,data:rows.map(function(row) { return row.revenue_cents/100; })},
        {id:'accounts',name:accountsName,type:'line',symbol:'triangle',symbolSize:9,lineStyle:{width:3,type:'dotted'},
          ...pointLabels(colors.accounts,units,{distance:4}),
          data:rows.map(function(row) { return row.buying_accounts ?? null; })},
      ],
    };
  }

  function create(options) {
    var element=options.element;
    var active=null;
    var sequence=0;
    var requestPrefix=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);

    function button(label, handler, attributes) {
      var control=element('button',Object.assign({type:'button',class:'sales-chart-control',text:label},attributes));
      control.addEventListener('click',handler);
      return control;
    }

    function current(view) {
      return view === active && view.dialog.open;
    }

    function dispose(view) {
      if(view.observer) { view.observer.disconnect(); view.observer=null; }
      if(view.chart) { view.chart.dispose(); view.chart=null; }
    }

    function failed(view, message) {
      if(!current(view)) return;
      window.clearTimeout(view.timer);
      view.request=null;
      view.status.textContent=message;
      view.retry.hidden=false;
      dispose(view);
      view.content.replaceChildren(view.status,view.retry);
    }

    function request(view) {
      var id=requestPrefix+'-'+(++sequence);
      view.request=id;
      view.retry.hidden=true;
      view.status.textContent='Loading monthly sales…';
      view.timer=window.setTimeout(function() { failed(view,'The report has not responded.'); },10000);
      window.fetch('post.php',{
        method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({topic:'session/'+options.session+'/product_sales_chart',
          msg:JSON.stringify({request:id,product:view.product})}),
      }).then(function(response) {
        if(!response.ok) throw new Error('Chart request failed');
        return response.json();
      }).then(function(result) {
        if(result.done !== 1) throw new Error('Chart request failed');
      }).catch(function() {
        if(view.request === id) failed(view,'Could not request monthly sales.');
      });
    }

    function render(view, reply, engine) {
      var rows=reply.rows;
      var span=rows.slice(-12).some(function(row) { return row.units > 0; }) ? Math.min(12,rows.length) : rows.length;
      var start=rows.length-span;
      var end=rows.length-1;
      var style=window.getComputedStyle(view.dialog);
      var colors={ink:style.getPropertyValue('--chart-ink').trim(),line:style.getPropertyValue('--chart-line').trim(),
        units:style.getPropertyValue('--chart-units').trim(),revenue:style.getPropertyValue('--chart-revenue').trim(),
        accounts:style.getPropertyValue('--chart-accounts').trim(),
        background:style.getPropertyValue('--chart-background').trim(),pointer:style.getPropertyValue('--chart-pointer').trim(),
        selection:style.getPropertyValue('--chart-selection').trim()};
      var toolbar=element('div',{class:'sales-chart-toolbar'});
      var range=element('div',{class:'sales-chart-controls',role:'group','aria-label':'Date range'});
      var lines=element('div',{class:'sales-chart-controls',role:'group','aria-label':'Visible lines'});
      var tools=element('div',{class:'sales-chart-controls',role:'group','aria-label':'Chart tools'});
      var metrics=element('div',{class:'sales-chart-metrics','aria-label':'Totals for visible months'});
      var plot=element('div',{class:'sales-chart-plot',role:'img','aria-label':'Monthly units sold, buying accounts and revenue'});
      var hint=element('p',{class:'sales-chart-hint',text:rows.length > 1 ? 'Tap a month for exact values. Pinch or drag the range handles to zoom.' : 'Tap the chart for exact values.'});
      var details=element('details',{class:'sales-chart-data'});
      var data=element('div',{class:'sales-chart-table-wrap'});
      details.appendChild(element('summary',{text:'Monthly data'}));
      details.appendChild(data);
      [range,lines,tools].forEach(function(group) { toolbar.appendChild(group); });
      [metrics,toolbar,plot,hint,details].forEach(function(node) { view.content.appendChild(node); });
      view.status.remove();
      view.retry.remove();

      var chart=engine.init(plot,null,{renderer:'canvas',useCoarsePointer:true,pointerSize:32,
        devicePixelRatio:Math.min(window.devicePixelRatio || 1,2)});
      view.chart=chart;
      var baseOptions=chartOptions(rows,colors,start);
      var presetButtons=[];
      var visibleButtons=[];
      var metricsValues=['Units sold','Revenue','Peak month by units'].map(function(label) {
        var card=element('div',{class:'sales-chart-metric'});
        var value=element('strong');
        card.appendChild(element('span',{text:label}));
        card.appendChild(value);
        metrics.appendChild(card);
        return value;
      });

      function updateTable() {
        if(!details.open) return;
        var table=element('table',{'aria-label':'Units, buying accounts and revenue for visible months'});
        var head=element('thead');
        var heading=element('tr');
        ['Month',unitsName,accountsName,revenueName].forEach(function(label) { heading.appendChild(element('th',{scope:'col',text:label})); });
        head.appendChild(heading);
        table.appendChild(head);
        var body=element('tbody');
        rows.slice(start,end+1).forEach(function(row) {
          var tr=element('tr');
          tr.appendChild(element('th',{scope:'row',text:monthLabel(row.month)}));
          tr.appendChild(element('td',{text:units.format(row.units)}));
          tr.appendChild(element('td',{text:row.buying_accounts == null ? '—' : units.format(row.buying_accounts)}));
          tr.appendChild(element('td',{text:euros.format(row.revenue_cents/100)}));
          body.appendChild(tr);
        });
        table.appendChild(body);
        data.replaceChildren(table);
      }

      function updateRange() {
        if(baseOptions.dataZoom.length) {
          var zoom=chart.getOption().dataZoom[0];
          start=Math.round((zoom.start ?? 0)*(rows.length-1)/100);
          end=Math.round((zoom.end ?? 100)*(rows.length-1)/100);
        }
        var shown=rows.slice(start,end+1);
        var totals={units:0,revenue:0};
        var peak=shown[0];
        shown.forEach(function(row) {
          totals.units+=row.units;
          totals.revenue+=row.revenue_cents;
          if(row.units > peak.units) peak=row;
        });
        metricsValues[0].textContent=units.format(totals.units);
        metricsValues[1].textContent=euros.format(totals.revenue/100);
        metricsValues[2].textContent=peak && peak.units ? monthLabel(peak.month)+' · '+units.format(peak.units) : '—';
        presetButtons.forEach(function(preset) {
          preset.button.setAttribute('aria-pressed',String(end === rows.length-1 && start === rows.length-preset.span));
        });
        updateTable();
      }

      [3,6,12].filter(function(months) { return months < rows.length; }).concat(rows.length).forEach(function(months) {
        var control=button(months === rows.length ? 'All history' : months+' months',function() {
          if(baseOptions.dataZoom.length) chart.dispatchAction({type:'dataZoom',dataZoomId:'months',
            startValue:rows.length-months,endValue:rows.length-1});
        },{'aria-pressed':'false'});
        range.appendChild(control);
        presetButtons.push({button:control,span:months});
      });
      ['All','Units','Accounts','Revenue'].forEach(function(mode) {
        var all=mode === 'All';
        var control=button(mode,function() {
          var showUnits=all || mode === 'Units';
          var showRevenue=all || mode === 'Revenue';
          chart.setOption({legend:{selected:{[unitsName]:showUnits,
            [revenueName]:showRevenue,[accountsName]:all || mode === 'Accounts'}},
            yAxis:[{show:showUnits},{show:showRevenue}]});
          visibleButtons.forEach(function(item) { item.setAttribute('aria-pressed',String(item === control)); });
        },{'aria-pressed':String(all),'data-series':mode.toLowerCase()});
        lines.appendChild(control);
        visibleButtons.push(control);
      });
      var highlight=button('Peak & average',function() {
        var enabled=highlight.getAttribute('aria-pressed') !== 'true';
        highlight.setAttribute('aria-pressed',String(enabled));
        chart.setOption({series:[
          {id:'units',label:'Units avg.',position:'insideStartTop',symbol:'circle',size:18},
          {id:'revenue',label:'Revenue avg.',position:'insideEndTop',symbol:'diamond',size:12},
          {id:'accounts',label:'Accounts avg.',position:'insideMiddleTop',symbol:'triangle',size:13},
        ].map(function(mark) {
          return {id:mark.id,markLine:{symbol:'none',label:{formatter:mark.label,
            position:mark.position,distance:[5,58],color:colors[mark.id],fontSize:11},data:enabled ? [{type:'average',name:'Average'}] : []},
            markPoint:{symbol:mark.symbol,symbolSize:mark.size,label:{show:false},
              itemStyle:{borderColor:colors.background,borderWidth:2},data:enabled ? [{type:'max',name:'Peak'}] : []}};
        })});
      },{'aria-pressed':'false'});
      tools.appendChild(highlight);
      tools.appendChild(button('Save image',function() {
        var image=element('a',{href:chart.getDataURL({type:'png',pixelRatio:2,backgroundColor:colors.background}),
          download:'sales-'+view.product.replace(/[^\w-]+/g,'-')+'.png'});
        image.click();
      }));
      details.addEventListener('toggle',updateTable);
      chart.setOption(baseOptions);
      chart.on('datazoom',updateRange);
      updateRange();
      if(window.ResizeObserver) {
        view.observer=new window.ResizeObserver(function() { chart.resize(); });
        view.observer.observe(plot);
      }
      var date=reply.as_of.slice(0,10);
      view.subtitle.replaceChildren(document.createTextNode('Monthly sales and revenue · Through '),
        element('time',{datetime:date,text:date}));
    }

    function open(product, trigger) {
      if(active && active.dialog.open) return;
      var view={product:product};
      var dialog=element('dialog',{class:'sales-chart-dialog','aria-labelledby':'SalesChartTitle'});
      var header=element('header',{class:'sales-chart-header'});
      var title=element('div');
      title.appendChild(element('h2',{id:'SalesChartTitle',text:product}));
      view.subtitle=element('p',{text:'Monthly sales and revenue'});
      title.appendChild(view.subtitle);
      header.appendChild(title);
      header.appendChild(button('Close',function() { dialog.close(); },{class:'sales-chart-control sales-chart-close',autofocus:''}));
      view.dialog=dialog;
      view.content=element('div',{class:'sales-chart-content'});
      view.status=element('p',{class:'sales-chart-status',role:'status'});
      view.retry=button('Retry',function() { request(view); });
      view.content.appendChild(view.status);
      view.content.appendChild(view.retry);
      dialog.appendChild(header);
      dialog.appendChild(view.content);
      dialog.addEventListener('close',function() {
        window.clearTimeout(view.timer);
        dispose(view);
        dialog.remove();
        if(active === view) active=null;
        if(trigger.isConnected) trigger.focus({preventScroll:true});
      });
      active=view;
      document.body.appendChild(dialog);
      dialog.showModal();
      request(view);
    }

    function receive(reply) {
      var view=active;
      if(!view || !current(view) || reply.request !== view.request) return;
      window.clearTimeout(view.timer);
      view.request=null;
      if(!Array.isArray(reply.rows)) { failed(view,'Sales history is unavailable.'); return; }
      if(!reply.rows.length) { view.status.textContent='No monthly sales found for this product.'; return; }
      loadLibrary().then(function(engine) {
        if(current(view)) render(view,reply,engine);
      }).catch(function(error) {
        console.error('Product chart failed',error);
        failed(view,'Could not display the chart.');
      });
    }

    return {open:open,receive:receive};
  }

  window.HackBankSalesChart={create:create,loadLibrary:loadLibrary};
})(window, document);
