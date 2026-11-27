(function(window) {
  var periods=[['30d','30 days'],['90d','90 days'],['1y','1 year'],['3y','3 years']];
  var dayMs=86400000;
  var dates=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
  var datesWithYear=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'2-digit',timeZone:'UTC'});
  var quantity=new Intl.NumberFormat();

  function dayStamp(date) {
    return Date.parse(date+'T00:00:00Z');
  }

  function quarterBands(start,end,colors) {
    var date=new Date(start);
    var year=date.getUTCFullYear();
    var month=Math.floor(date.getUTCMonth()/3)*3;
    var bands=[];
    for(var cursor=start; cursor<end; month+=3) {
      var next=Math.min(end,Date.UTC(year,month+3,1));
      var quarter=new Date(Date.UTC(year,month,1));
      bands.push([{
        xAxis:cursor,
        name:'Q'+(quarter.getUTCMonth()/3+1)+' '+quarter.getUTCFullYear(),
        itemStyle:{color:bands.length%2 ? colors.background : colors.panel},
      },{xAxis:next}]);
      cursor=next;
    }
    return bands;
  }

  function render(content, reply, engine, element) {
    var rows=reply.rows;
    var start=dayStamp(reply.from);
    var end=dayStamp(reply.through);
    var names=rows.map(function(row) { return row.product; });
    var points=rows.flatMap(function(row) {
      return row.days.map(function(day) { return [dayStamp(day[0]),row.product,day[1]]; });
    });
    function dotSize(point) {
      return Math.max(18,6*quantity.format(point[2]).length+9);
    }
    var maxDot=points.reduce(function(max,point) { return Math.max(max,dotSize(point)); },18);
    var style=window.getComputedStyle(content);
    var colors={};
    ['background','panel','ink','muted','line','units','selection'].forEach(function(name) {
      colors[name]=style.getPropertyValue('--chart-'+name).trim();
    });
    var caption=element('p',{class:'sales-chart-hint',text:reply.from+' to '+reply.through+' · Most recently bought products first.'});
    var plot=element('div',{class:'purchase-timeline-plot',role:'img','aria-label':'Units purchased by product and day from '+reply.from+' to '+reply.through});
    plot.style.height=Math.max(170,108+rows.length*(maxDot+4))+'px';
    var hint=element('p',{class:'sales-chart-hint',text:'Each dot totals one day. Tap a dot for its date and quantity. Drag the date handles to zoom.'});
    content.replaceChildren(caption,plot,hint);

    var chart=engine.init(plot,null,{renderer:'canvas',useCoarsePointer:true,pointerSize:24,
      devicePixelRatio:Math.min(window.devicePixelRatio || 1,2)});
    var observer;

    function labelWidth() {
      return Math.max(62,Math.min(225,plot.clientWidth*0.29-12));
    }

    var bands=quarterBands(start,end,colors);
    var quarterSpan=new Map(bands.map(function(band) { return [band[0].name,band[1].xAxis-band[0].xAxis]; }));
    var dateLabels=end-start>366*dayMs ? datesWithYear : dates;
    function quarterLabel(band) {
      var width=(plot.clientWidth-labelWidth()-38)*quarterSpan.get(band.name)/(end-start);
      if(width>=54) return band.name;
      if(width>=32) return band.name.slice(0,2)+'’'+band.name.slice(-2);
      return width>=16 ? band.name.slice(0,2) : '';
    }

    function cleanup() {
      if(observer) observer.disconnect();
      chart.dispose();
    }

    try {
      chart.setOption({
        useUTC:true,animation:false,backgroundColor:colors.background,textStyle:{color:colors.ink},
        grid:{left:labelWidth()+14,right:24,top:74,bottom:34},
        xAxis:{type:'time',min:start,max:end,splitNumber:6,axisLabel:{hideOverlap:true,color:colors.muted,
          formatter:function(value) { return dateLabels.format(value); }},axisLine:{lineStyle:{color:colors.line}},splitLine:{show:false}},
        yAxis:{type:'category',inverse:true,data:names,axisLine:{show:false},axisTick:{show:false},
          axisLabel:{interval:0,color:colors.ink,width:labelWidth(),overflow:'truncate'}},
        dataZoom:[{type:'slider',xAxisIndex:0,height:36,top:5,handleSize:'100%',brushSelect:false,
          handleIcon:'path://M4 0h8q4 0 4 4v24q0 4-4 4H4q-4 0-4-4V4q0-4 4-4Z',
          textStyle:{color:colors.ink},borderColor:colors.line,backgroundColor:colors.background,
          fillerColor:colors.selection,handleStyle:{color:colors.units},showDetail:false}],
        tooltip:{trigger:'item',triggerOn:'mousemove|click',renderMode:'richText',confine:true,
          backgroundColor:colors.background,borderColor:colors.line,textStyle:{color:colors.ink},
          formatter:function(point) {
            return point.value[1]+'\n'+new Date(point.value[0]).toISOString().slice(0,10)+' · '+quantity.format(point.value[2])+' units';
          }},
        series:[{id:'purchases',type:'scatter',z:3,dimensions:['day','product','units'],encode:{x:'day',y:'product'},
          data:points,symbolSize:dotSize,itemStyle:{color:colors.units,opacity:1},
          label:{show:true,position:'inside',color:colors.background,fontSize:11,fontWeight:700,
            formatter:function(point) { return quantity.format(point.value[2]); }},
          labelLayout:{hideOverlap:true},emphasis:{scale:true,label:{show:true}},
          markLine:{silent:true,z:2,symbol:'none',label:{show:false},lineStyle:{type:'solid',color:colors.line},
            data:names.map(function(product) { return {yAxis:product}; })},
          markArea:{silent:true,label:{position:'top',color:colors.muted,fontSize:11,formatter:quarterLabel},
            itemStyle:{opacity:.65},data:bands},
        }],
      });
      if(window.ResizeObserver) {
        observer=new window.ResizeObserver(function() {
          var width=plot.clientWidth;
          var height=plot.clientHeight;
          if(chart.isDisposed() || !width || !height || (width===chart.getWidth() && height===chart.getHeight())) return;
          chart.resize();
          chart.setOption({grid:{left:labelWidth()+14},yAxis:{axisLabel:{width:labelWidth()}}});
        });
        observer.observe(plot);
      }
    } catch(error) {
      cleanup();
      throw error;
    }
    return cleanup;
  }

  function mount(parent,config) {
    var element=config.element;
    var section=element('section',{class:'purchase-timeline','aria-labelledby':'PurchaseTimelineTitle'});
    var header=element('header',{class:'purchase-timeline-header'});
    var ranges=element('div',{class:'purchase-timeline-controls',role:'group','aria-label':'Timeline date range'});
    var content=element('div',{class:'purchase-timeline-content'});
    header.append(element('h2',{id:'PurchaseTimelineTitle',text:'Purchase timeline'}),ranges);
    section.append(header,content);
    parent.appendChild(section);
    var scroller=section.closest('#MainButtons');
    var prefix='timeline-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    var sequence=0;
    var active;
    var timer;
    var cleanup;
    var selectedPeriod;
    var periodButtons=new Map();

    function preserveRangePosition() {
      if(!scroller) return;
      // Leave enough room below the controls for the current scroll position.
      var bottom=scroller.getBoundingClientRect().top+scroller.clientTop+scroller.clientHeight;
      var height=bottom-section.getBoundingClientRect().top;
      section.style.minHeight=scroller.scrollTop > 0 && height > 0 ? Math.ceil(height)+'px' : '';
    }

    function status(text,retry) {
      preserveRangePosition();
      content.replaceChildren(element('p',{class:'sales-chart-status',role:'status',text:text}));
      if(retry) {
        var button=element('button',{type:'button',class:'sales-chart-control',text:'Try again'});
        button.addEventListener('click',function() { load(selectedPeriod); });
        content.appendChild(button);
      }
    }

    function dispose() {
      active=null;
      window.clearTimeout(timer);
      if(cleanup) { cleanup(); cleanup=null; }
    }

    function current(request) {
      return active===request && section.isConnected;
    }

    function fail(request,text) {
      if(!current(request)) return;
      dispose();
      status(text,true);
    }

    function load(period) {
      if(active && active.period===period) return;
      dispose();
      selectedPeriod=period;
      periodButtons.forEach(function(button,key) { button.setAttribute('aria-pressed',String(key===period)); });
      var request={id:prefix+'-'+(++sequence),period:period,pending:true};
      active=request;
      status('Loading purchase timeline…');
      timer=window.setTimeout(function() { fail(request,'The purchase timeline has not responded.'); },15000);
      window.fetch('post.php',{method:'POST',body:new URLSearchParams({
        topic:'session/'+config.session+'/purchase_timeline',
        msg:JSON.stringify({request:request.id,user:config.user,period:period}),
      })}).then(function(response) {
        if(!response.ok) throw new Error('Timeline request failed');
        return response.json();
      }).then(function(reply) {
        if(reply.done!==1) throw new Error('Timeline request rejected');
      }).catch(function() {
        if(request.pending) fail(request,'Could not load the purchase timeline.');
      });
    }

    function receive(reply) {
      var request=active;
      if(!request || !request.pending || request.id!==reply.request || request.period!==reply.period || !current(request)) return;
      request.pending=false;
      window.clearTimeout(timer);
      if(!Array.isArray(reply.rows)) {
        fail(request,'Purchase history is unavailable.');
        return;
      }
      if(!reply.rows.length) {
        status('No completed purchases from '+reply.from+' to '+reply.through+'.');
        return;
      }
      window.HackBankSalesChart.loadLibrary().then(function(engine) {
        if(!current(request)) return;
        preserveRangePosition();
        cleanup=render(content,reply,engine,element);
      }).catch(function(error) {
        console.error('Purchase timeline failed',error);
        fail(request,'Could not display the purchase timeline.');
      });
    }

    periods.forEach(function(period) {
      var button=element('button',{type:'button',class:'sales-chart-control',text:period[1]});
      button.addEventListener('click',function() { load(period[0]); });
      periodButtons.set(period[0],button);
      ranges.appendChild(button);
    });
    load('1y');
    return {receive:receive,dispose:dispose};
  }

  window.HackBankPurchaseTimeline={mount:mount};
})(window);
